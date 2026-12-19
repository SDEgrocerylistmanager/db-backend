const { pool } = require('../config/database');

const publicColumns = 'id, username, email, telegram_chat_id';

// The account of an Authentik subject, created on its first request.
// Concurrent first requests are safe: the losing INSERT waits for the winner, then does nothing.
async function ensureAuthentikUser(id) {
    await pool.query(
        `INSERT INTO users (id, username)
         VALUES ($1, $2)
         ON CONFLICT (id) DO NOTHING`,
        [id, `authentik:${id}`],
    );
    const result = await pool.query(`SELECT ${publicColumns} FROM users WHERE id = $1`, [id]);
    return result.rows[0] || null;
}

async function updateProfile(id, fields) {
    const columns = Object.keys(fields);
    const assignments = columns.map((column, index) => `"${column}" = $${index + 1}`).join(', ');
    const values = columns.map((column) => fields[column]);
    const result = await pool.query(
        `UPDATE users SET ${assignments} WHERE id = $${columns.length + 1} RETURNING ${publicColumns}`,
        [...values, id],
    );
    return result.rows[0] || null;
}

// Lists, list items and product history go with the user (ON DELETE CASCADE).
async function deleteById(id) {
    const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    return result.rowCount > 0;
}

module.exports = {
    deleteById,
    ensureAuthentikUser,
    updateProfile,
};
