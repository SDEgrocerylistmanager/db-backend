const { pool } = require('../config/database');

const itemColumns = 'li.id, li.list_id, li.item_name, li.category, li.quantity, li.last_added_at';

async function inTransaction(callback) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function recordProductHistory(client, userId, itemName, category) {
    // Serialize identical product creation, including the nullable-category case.
    await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [JSON.stringify([itemName, category])],
    );

    let product = await client.query(
        `SELECT id FROM products
         WHERE name = $1 AND category IS NOT DISTINCT FROM $2
         ORDER BY id
         LIMIT 1`,
        [itemName, category],
    );
    if (!product.rows[0]) {
        product = await client.query(
            'INSERT INTO products (name, category) VALUES ($1, $2) RETURNING id',
            [itemName, category],
        );
    }

    await client.query(
        `INSERT INTO product_history (product_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT (product_id, user_id)
         DO UPDATE SET action_ts = now()`,
        [product.rows[0].id, userId],
    );
}

async function listForOwner(listId, ownerId, limit, offset) {
    const result = await pool.query(
        `SELECT ${itemColumns}
         FROM list_items AS li
         JOIN lists AS l ON l.id = li.list_id AND l.owner_id = li.user_id
         WHERE li.list_id = $1 AND l.owner_id = $2
         ORDER BY li.id DESC
         LIMIT $3 OFFSET $4`,
        [listId, ownerId, limit, offset],
    );
    return result.rows;
}

async function getForOwner(listId, itemId, ownerId) {
    const result = await pool.query(
        `SELECT ${itemColumns}
         FROM list_items AS li
         JOIN lists AS l ON l.id = li.list_id AND l.owner_id = li.user_id
         WHERE li.list_id = $1 AND li.id = $2 AND l.owner_id = $3`,
        [listId, itemId, ownerId],
    );
    return result.rows[0] || null;
}

async function createForOwner(listId, ownerId, values) {
    return inTransaction(async (client) => {
        const listExists = await client.query(
            'SELECT id FROM lists WHERE id = $1 AND owner_id = $2',
            [listId, ownerId],
        );
        if (!listExists.rows[0]) {
            return null;
        }

        // Serialize duplicate-name merges so concurrent POSTs sum instead of duplicating.
        await client.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [JSON.stringify([listId, values.item_name.toLowerCase()])],
        );

        // If one or more items with the same name (case-insensitive) already
        // exist in the list, merge all quantities into the oldest existing row.
        const existing = await client.query(
            `SELECT id, quantity
             FROM list_items
             WHERE list_id = $1 AND user_id = $2
               AND lower(item_name) = lower($3)
             ORDER BY id
             FOR UPDATE`,
            [listId, ownerId, values.item_name],
        );
        if (existing.rows[0]) {
            const keepId = existing.rows[0].id;
            const mergedQuantity = existing.rows.reduce(
                (total, row) => total + Number(row.quantity),
                values.quantity,
            );
            const merged = await client.query(
                `UPDATE list_items
                 SET quantity = $4, last_added_at = now()
                 WHERE id = $1 AND list_id = $2 AND user_id = $3
                 RETURNING id, list_id, item_name, category, quantity, last_added_at`,
                [keepId, listId, ownerId, mergedQuantity],
            );
            await client.query(
                `DELETE FROM list_items
                 WHERE list_id = $1 AND user_id = $2
                   AND lower(item_name) = lower($3)
                   AND id <> $4`,
                [listId, ownerId, values.item_name, keepId],
            );
            await client.query('UPDATE lists SET last_ts = now() WHERE id = $1 AND owner_id = $2', [listId, ownerId]);
            return merged.rows[0];
        }

        const inserted = await client.query(
            `INSERT INTO list_items (list_id, user_id, item_name, category, quantity)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, list_id, item_name, category, quantity, last_added_at`,
            [listId, ownerId, values.item_name, values.category, values.quantity],
        );

        await recordProductHistory(client, ownerId, values.item_name, values.category);
        await client.query('UPDATE lists SET last_ts = now() WHERE id = $1 AND owner_id = $2', [listId, ownerId]);
        return inserted.rows[0];
    });
}

async function updateForOwner(listId, itemId, ownerId, values) {
    return inTransaction(async (client) => {
        const current = await client.query(
            `SELECT li.item_name, li.category
             FROM list_items AS li
             JOIN lists AS l ON l.id = li.list_id AND l.owner_id = li.user_id
             WHERE li.list_id = $1 AND li.id = $2 AND l.owner_id = $3
             FOR UPDATE OF li`,
            [listId, itemId, ownerId],
        );
        if (!current.rows[0]) {
            return null;
        }

        const columns = Object.keys(values);
        const assignments = columns.map((column, index) => `"${column}" = $${index + 1}`).join(', ');
        const updated = await client.query(
            `UPDATE list_items AS li
             SET ${assignments}
             FROM lists AS l
             WHERE li.id = $${columns.length + 1}
               AND li.list_id = $${columns.length + 2}
               AND li.user_id = $${columns.length + 3}
               AND l.id = li.list_id
               AND l.owner_id = $${columns.length + 3}
             RETURNING li.id, li.list_id, li.item_name, li.category, li.quantity, li.last_added_at`,
            [...columns.map((column) => values[column]), itemId, listId, ownerId],
        );
        if (!updated.rows[0]) {
            return null;
        }

        if (updated.rows[0].item_name !== current.rows[0].item_name
            || updated.rows[0].category !== current.rows[0].category) {
            await recordProductHistory(client, ownerId, updated.rows[0].item_name, updated.rows[0].category);
        }
        await client.query('UPDATE lists SET last_ts = now() WHERE id = $1 AND owner_id = $2', [listId, ownerId]);
        return updated.rows[0];
    });
}

async function deleteForOwner(listId, itemId, ownerId) {
    return inTransaction(async (client) => {
        const deleted = await client.query(
            `DELETE FROM list_items AS li
             USING lists AS l
             WHERE li.id = $1 AND li.list_id = $2 AND li.user_id = $3
               AND l.id = li.list_id AND l.owner_id = $3
             RETURNING li.id`,
            [itemId, listId, ownerId],
        );
        if (!deleted.rows[0]) {
            return false;
        }
        await client.query('UPDATE lists SET last_ts = now() WHERE id = $1 AND owner_id = $2', [listId, ownerId]);
        return true;
    });
}

async function suggestionsForOwner(ownerId, limit, offset) {
    const result = await pool.query(
        `SELECT p.id AS product_id, p.name, p.category, ph.action_ts
         FROM product_history AS ph
         JOIN products AS p ON p.id = ph.product_id
         WHERE ph.user_id = $1
         ORDER BY ph.action_ts DESC, p.id
         LIMIT $2 OFFSET $3`,
        [ownerId, limit, offset],
    );
    return result.rows;
}

async function suggestionForOwner(productId, ownerId) {
    const result = await pool.query(
        `SELECT p.id AS product_id, p.name, p.category, ph.action_ts
         FROM product_history AS ph
         JOIN products AS p ON p.id = ph.product_id
         WHERE ph.product_id = $1 AND ph.user_id = $2`,
        [productId, ownerId],
    );
    return result.rows[0] || null;
}

module.exports = {
    createForOwner,
    deleteForOwner,
    getForOwner,
    listForOwner,
    suggestionForOwner,
    suggestionsForOwner,
    updateForOwner,
};
