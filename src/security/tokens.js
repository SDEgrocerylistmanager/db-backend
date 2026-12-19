const DEFAULT_AUTHENTIK_ISSUER = 'http://authentik-server:9000/application/o/grocery/';
const DEFAULT_AUTHENTIK_JWKS_URL = 'http://authentik-server:9000/application/o/grocery/jwks/';

let josePromise;
let remoteJwks;

function getJose() {
    josePromise ||= import('jose');
    return josePromise;
}

// Verifies an access token issued by Authentik and returns its claims.
async function verifyToken(token) {
    const jose = await getJose();
    if (!remoteJwks) {
        remoteJwks = jose.createRemoteJWKSet(new URL(process.env.AUTHENTIK_JWKS_URL || DEFAULT_AUTHENTIK_JWKS_URL));
    }
    const audience = (process.env.AUTHENTIK_AUDIENCE || 'grocery-sso')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    const { payload } = await jose.jwtVerify(token, remoteJwks, {
        algorithms: ['RS256'],
        issuer: process.env.AUTHENTIK_ISSUER || DEFAULT_AUTHENTIK_ISSUER,
        audience,
        clockTolerance: 5,
    });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new Error('JWT subject is required.');
    }
    return payload;
}

module.exports = { verifyToken };
