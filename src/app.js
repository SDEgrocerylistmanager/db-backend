const cors = require('cors');
const express = require('express');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const { createOpenApiSpec } = require('./docs/openapi');
const { parseTrustProxy } = require('./config/trustProxy');
const { errorHandler } = require('./middleware/errorHandler');
const { authenticate } = require('./middleware/authenticate');
const { resolveUser } = require('./middleware/resolveUser');
const authRouter = require('./routes/auth');
const apiRouter = require('./routes/api');

const app = express();
const protocol = process.env.PROTOCOL || 'http';
const ip = process.env.IP_ADDRESS || 'localhost';
const port = Number(process.env.PORT || 8080);
const serverUrl = process.env.PUBLIC_API_URL || `${protocol}://${ip}:${port}`;
const openApiSpec = createOpenApiSpec({ serverUrl });
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);

// Must be set before the rate limiters: they key clients by req.ip.
if (trustProxy !== undefined) {
    app.set('trust proxy', trustProxy);
}

app.use(rateLimit({
    windowMs: 30 * 1000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many requests.' }),
}));
app.use(cors({
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    optionsSuccessStatus: 200,
}));
app.use(express.json());

app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/openapi.json', (req, res) => res.json(openApiSpec));
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
app.use('/api/v1/auth', authRouter);
app.use('/api/v1', authenticate, resolveUser, apiRouter);

app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use(errorHandler);

module.exports = app;
