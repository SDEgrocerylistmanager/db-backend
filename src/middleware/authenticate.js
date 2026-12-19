const { verifyToken } = require('../security/tokens');

async function authenticate(req, res, next) {
    const authorization = req.get('authorization');
    const match = authorization && authorization.match(/^Bearer\s+(\S+)$/i);

    if (!match) {
        return res.status(401).json({ error: 'A bearer token is required.' });
    }

    try {
        req.auth = await verifyToken(match[1]);
        return next();
    } catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT'
            || error.code === 'ERR_JOSE_GENERIC'
            || error instanceof TypeError) {
            return res.status(503).json({ error: 'Token verification is temporarily unavailable.' });
        }
        return res.status(401).json({ error: 'The bearer token is invalid or expired.' });
    }
}

module.exports = { authenticate };
