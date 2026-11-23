const fs = require('node:fs/promises');
const path = require('node:path');
const { pool } = require('./database');

const migrationsDirectoryCandidates = [
    process.env.DATABASE_MIGRATIONS_DIR,
    path.resolve(__dirname, '../../database/migrations'),
    path.resolve(__dirname, '../../../database/migrations'),
    path.resolve(__dirname, '../../migrations'),
].filter(Boolean);

async function getMigrationsDirectory() {
    for (const directory of migrationsDirectoryCandidates) {
        try {
            await fs.access(directory);
            return directory;
        } catch {
            // Try the next supported checkout layout.
        }
    }

    throw new Error(
        'Database migrations were not found. Set DATABASE_MIGRATIONS_DIR or check out the database repository in the workspace.',
    );
}

async function runMigrations() {
    const client = await pool.connect();
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS backend_schema_migrations (
                name text PRIMARY KEY,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        `);
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('grocery-db-backend-migrations', 0))");

        const migrationsDirectory = await getMigrationsDirectory();
        const files = (await fs.readdir(migrationsDirectory))
            .filter((file) => file.endsWith('.sql'))
            .sort();

        for (const file of files) {
            const alreadyApplied = await client.query(
                'SELECT 1 FROM backend_schema_migrations WHERE name = $1',
                [file],
            );
            if (alreadyApplied.rowCount > 0) continue;

            const sql = await fs.readFile(path.join(migrationsDirectory, file), 'utf8');
            await client.query(sql);
            await client.query('INSERT INTO backend_schema_migrations (name) VALUES ($1)', [file]);
        }

        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

module.exports = { runMigrations };
