const cors = require('cors');
const express = require('express');
const app = express();
const swaggerUi = require('swagger-ui-express');
const swaggerJsDoc = require('swagger-jsdoc');
const reteLimit = require('express-rate-limit');
const dotenv = require('dotenv');
dotenv.config();

/** Port for the backend server */
const port = process.env.PORT || 8080;
/** IP address */
const ip = process.env.IP_ADDRESS || 'localhost';
/** Protocol */
const protocol = process.env.PROTOCOL || 'http';
/** URL */
const url = `${protocol}://${ip}:${port}`;

/** Rate limiting middleware to prevent abuse */
const limiter = reteLimit({
    windowMs: 30 * 1000, // 1/2 minute
    max: 120, // Limit each IP to 120 requests per windowMs
});
app.use(limiter);

/** Middleware to enable CORS */
app.use(cors({
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    optionsSuccessStatus: 200
}));

/** Middleware to parse JSON request bodies */
app.use(express.json());

/** Swagger options for API documentation */
const swaggerOptions = {
    definition: {
        openapi: '3.1.0',
        info: {
            title: 'Grocery List Manager Database Backend',
            version: '1.0.0',
            "summary": 'API for Grocery List Manager',
            description: 'Server which provides APIs for Grocery List Manager website to manage the database',
            "license": {
                "name": "GNU General Public License v3.0",
                "url": "https://www.gnu.org/licenses/gpl-3.0.en.html"
            },
        },
        servers: [
            {
                url: url,
            },
        ],
        security: [
            {
                bearerAuth: []
            }
        ],
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Enter JWT token received at login'
                }
            }
        },
    },
    apis: ['./server.js'],
};

/**
 * Use Swagger UI to serve the API documentation
 */
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerJsDoc(swaggerOptions)));

/**
 * Start the server
 * @param {number} port - The port number to listen on.
 */
app.listen(port, () => {
    console.log(`Server running at ${url}`);
    console.log(`API documentation available at ${url}/api/docs`);
});
