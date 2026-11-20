require('dotenv').config();

const app = require('./src/app');
const { pool } = require('./src/config/database');
const { runMigrations } = require('./src/config/migrate');

const port = Number(process.env.PORT || 8080);
const ip = process.env.IP_ADDRESS || 'localhost';
const protocol = process.env.PROTOCOL || 'http';

async function migrateWithRetry() {
    const retryableErrors = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH']);
    for (let attempt = 1; attempt <= 30; attempt += 1) {
        try {
            await runMigrations();
            return;
        } catch (error) {
            if (!retryableErrors.has(error.code) || attempt === 30) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
    }
}

if (require.main === module) {
    let server;
    migrateWithRetry()
        .then(() => {
            server = app.listen(port, () => {
                console.log(`Server running at ${protocol}://${ip}:${port}`);
                console.log(`API documentation available at ${protocol}://${ip}:${port}/api/docs`);
            });
        })
        .catch(async (error) => {
            console.error('Database migration failed:', error.message);
            await pool.end();
            process.exitCode = 1;
        });

    const shutdown = () => {
        if (!server) {
            pool.end().finally(() => process.exit(0));
            return;
        }
        server.close(() => pool.end().finally(() => process.exit(0)));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

module.exports = app;
