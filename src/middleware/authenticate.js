const JWT_ISSUER = process.env.JWT_ISSUER || 'http://authentik-server:9000/application/o/grocery/';
const JWT_JWKS_URL = process.env.JWT_JWKS_URL || 'http://authentik-server:9000/application/o/grocery/jwks/';
const JWT_AUDIENCE = (process.env.JWT_AUDIENCE || 'grocery-sso')
    .split(',')
    .map((audience) => audience.trim())
    .filter(Boolean);

let jose;
let remoteJwks;

async function getJose() {
    if (!jose) {
        jose = await import('jose');
        remoteJwks = jose.createRemoteJWKSet(new URL(JWT_JWKS_URL));
    }
    return jose;
}

async function authenticate(req, res, next) {
    const authorization = req.get('authorization');
    const match = authorization && authorization.match(/^Bearer\s+(\S+)$/i);

    if (!match) {
        return res.status(401).json({ error: 'A bearer token is required.' });
    }

    try {
        const { jwtVerify } = await getJose();
        const { payload } = await jwtVerify(match[1], remoteJwks, {
            algorithms: ['RS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            clockTolerance: 5,
        });
        req.auth = payload;
        return next();
    } catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT' || error.code === 'ERR_JOSE_GENERIC' || error instanceof TypeError) {
            return res.status(503).json({ error: 'Token verification is temporarily unavailable.' });
        }
        return res.status(401).json({ error: 'The bearer token is invalid or expired.' });
    }
}

module.exports = { authenticate };
