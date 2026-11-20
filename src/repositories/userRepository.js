const { pool } = require('../config/database');

const publicColumns = 'id, username, email, telegram_chat_id';
const privateColumns = `${publicColumns}, password_hash`;

async function findById(id) {
    const result = await pool.query(`SELECT ${privateColumns} FROM users WHERE id = $1`, [id]);
    return result.rows[0] || null;
}

async function findByLoginIdentifier(identifier) {
    const result = await pool.query(
        `SELECT ${privateColumns}
         FROM users
         WHERE lower(username) = lower($1)
            OR (email IS NOT NULL AND lower(email) = lower($1))
         ORDER BY id`,
        [identifier],
    );
    return result.rows;
}

async function createLocalUser({ id, username, email, passwordHash }) {
    const result = await pool.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING ${privateColumns}`,
        [id, username, email, passwordHash],
    );
    return result.rows[0];
}

async function ensureAuthentikUser(id) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`authentik:${id}`]);
        const disabled = await client.query('SELECT 1 FROM disabled_authentik_subjects WHERE subject = $1', [id]);
        if (disabled.rowCount > 0) {
            await client.query('COMMIT');
            return null;
        }

        const inserted = await client.query(
            `INSERT INTO users (id, username, password_hash)
             VALUES ($1, $2, NULL)
             ON CONFLICT (id) DO NOTHING
             RETURNING ${publicColumns}`,
            [id, `authentik:${id}`],
        );
        if (inserted.rows[0]) {
            await client.query('COMMIT');
            return inserted.rows[0];
        }

        const existing = await client.query(`SELECT ${publicColumns} FROM users WHERE id = $1`, [id]);
        await client.query('COMMIT');
        return existing.rows[0] || null;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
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

async function updatePasswordHash(id, passwordHash) {
    const result = await pool.query(
        'UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id',
        [passwordHash, id],
    );
    return result.rowCount > 0;
}

async function deleteById(id, provider = 'local') {
    if (provider !== 'authentik') {
        const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
        return result.rowCount > 0;
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`authentik:${id}`]);
        await client.query(
            'INSERT INTO disabled_authentik_subjects (subject) VALUES ($1) ON CONFLICT (subject) DO NOTHING',
            [id],
        );
        const result = await client.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
        await client.query('COMMIT');
        return result.rowCount > 0;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    createLocalUser,
    deleteById,
    ensureAuthentikUser,
    findById,
    findByLoginIdentifier,
    updatePasswordHash,
    updateProfile,
};
