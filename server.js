require('dotenv').config();

const app = require('./src/app');
const { pool } = require('./src/config/database');

const port = Number(process.env.PORT || 8080);
const ip = process.env.IP_ADDRESS || 'localhost';
const protocol = process.env.PROTOCOL || 'http';

if (require.main === module) {
    const server = app.listen(port, () => {
        console.log(`Server running at ${protocol}://${ip}:${port}`);
        console.log(`API documentation available at ${protocol}://${ip}:${port}/api/docs`);
    });

    const shutdown = () => {
        server.close(() => pool.end().finally(() => process.exit(0)));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

module.exports = app;
