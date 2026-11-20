const { Pool, types } = require('pg');

// Return JSON numbers for schema-sized numerics and safely representable bigint IDs.
types.setTypeParser(1700, Number);
types.setTypeParser(20, (value) => {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : value;
});

const connectionConfig = process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.PGHOST || process.env.POSTGRES_HOST || 'localhost',
        port: Number(process.env.PGPORT || process.env.POSTGRES_PORT || 5432),
        database: process.env.PGDATABASE || process.env.POSTGRES_DB || 'grocery',
        user: process.env.PGUSER || process.env.POSTGRES_USER || 'grocery',
        password: process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD,
    };
const sslConfig = process.env.PGSSL === undefined
    ? {}
    : {
        ssl: process.env.PGSSL === 'true'
            ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' }
            : false,
    };

const pool = new Pool({
    ...connectionConfig,
    ...sslConfig,
    max: Number(process.env.PGPOOL_MAX || 10),
});

pool.on('error', (error) => {
    console.error('Unexpected PostgreSQL pool error:', error.message);
});

module.exports = { pool };
