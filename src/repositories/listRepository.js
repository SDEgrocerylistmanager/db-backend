const { pool } = require('../config/database');

async function listForOwner(ownerId, limit, offset) {
    const result = await pool.query(
        `SELECT id, owner_id, list_name, last_ts
         FROM lists
         WHERE owner_id = $1
         ORDER BY id DESC
         LIMIT $2 OFFSET $3`,
        [ownerId, limit, offset],
    );
    return result.rows;
}

async function getForOwner(listId, ownerId) {
    const result = await pool.query(
        'SELECT id, owner_id, list_name, last_ts FROM lists WHERE id = $1 AND owner_id = $2',
        [listId, ownerId],
    );
    return result.rows[0] || null;
}

async function create(ownerId, listName) {
    const result = await pool.query(
        'INSERT INTO lists (owner_id, list_name) VALUES ($1, $2) RETURNING id, owner_id, list_name, last_ts',
        [ownerId, listName],
    );
    return result.rows[0];
}

async function rename(listId, ownerId, listName) {
    const result = await pool.query(
        `UPDATE lists SET list_name = $1
         WHERE id = $2 AND owner_id = $3
         RETURNING id, owner_id, list_name, last_ts`,
        [listName, listId, ownerId],
    );
    return result.rows[0] || null;
}

async function deleteForOwner(listId, ownerId) {
    const result = await pool.query(
        'DELETE FROM lists WHERE id = $1 AND owner_id = $2 RETURNING id',
        [listId, ownerId],
    );
    return result.rowCount > 0;
}

module.exports = { create, deleteForOwner, getForOwner, listForOwner, rename };
