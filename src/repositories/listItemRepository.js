const { pool } = require('../config/database');

const itemColumns = 'li.id, li.list_id, li.item_name, li.category, li.quantity, li.last_added_at';

// Suggestions are ranked by frecency: each add counts 1, and its weight halves
// every SCORE_HALF_LIFE_DAYS. The stored score is its value at action_ts.
const SCORE_HALF_LIFE_DAYS = 30;
const SCORE_HALF_LIFE_SECONDS = SCORE_HALF_LIFE_DAYS * 24 * 60 * 60;

// SQL for the score of a product_history row decayed to now (float8: pg gives a JS number)
function decayedScore(alias) {
    return `(${alias}.score * power(0.5::float8,
        extract(epoch FROM now() - ${alias}.action_ts)::float8 / ${SCORE_HALF_LIFE_SECONDS}))`;
}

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

// `used`: the product was added to a list (+1 to its score). Renames and
// department changes only record the product and refresh its recency.
async function recordProductHistory(client, userId, itemName, category, { used }) {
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
        `INSERT INTO product_history (product_id, user_id, score)
         VALUES ($1, $2, $3)
         ON CONFLICT (product_id, user_id)
         DO UPDATE SET score = ${decayedScore('product_history')} + EXCLUDED.score,
                       action_ts = now()`,
        [product.rows[0].id, userId, used ? 1 : 0],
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
            // Adding it again is another use of the product
            await recordProductHistory(client, ownerId, merged.rows[0].item_name, merged.rows[0].category, { used: true });
            await client.query('UPDATE lists SET last_ts = now() WHERE id = $1 AND owner_id = $2', [listId, ownerId]);
            return merged.rows[0];
        }

        const inserted = await client.query(
            `INSERT INTO list_items (list_id, user_id, item_name, category, quantity)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, list_id, item_name, category, quantity, last_added_at`,
            [listId, ownerId, values.item_name, values.category, values.quantity],
        );

        await recordProductHistory(client, ownerId, values.item_name, values.category, { used: true });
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
            // An edit, not a use: "Sort into departments" must not raise the scores
            await recordProductHistory(client, ownerId, updated.rows[0].item_name, updated.rows[0].category, { used: false });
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

const suggestionColumns = `p.id AS product_id, p.name, p.category, ph.action_ts, ${decayedScore('ph')} AS score`;

// Highest score first; the most recent first on equal scores
async function suggestionsForOwner(ownerId, limit, offset) {
    const result = await pool.query(
        `SELECT ${suggestionColumns}
         FROM product_history AS ph
         JOIN products AS p ON p.id = ph.product_id
         WHERE ph.user_id = $1
         ORDER BY score DESC, ph.action_ts DESC, p.id
         LIMIT $2 OFFSET $3`,
        [ownerId, limit, offset],
    );
    return result.rows;
}

async function suggestionForOwner(productId, ownerId) {
    const result = await pool.query(
        `SELECT ${suggestionColumns}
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
