const DEFAULT_LOCAL_ISSUER = 'grocery-db-backend';
const DEFAULT_AUTHENTIK_ISSUER = 'http://authentik-server:9000/application/o/grocery/';

let josePromise;
let remoteJwks;

function getJose() {
    josePromise ||= import('jose');
    return josePromise;
}

function localIssuer() {
    return process.env.LOCAL_JWT_ISSUER || DEFAULT_LOCAL_ISSUER;
}

function authentikIssuer() {
    return process.env.AUTHENTIK_ISSUER || process.env.JWT_ISSUER || DEFAULT_AUTHENTIK_ISSUER;
}

function getLocalKey() {
    const secret = process.env.LOCAL_JWT_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32) {
        const error = new Error('LOCAL_JWT_SECRET must contain at least 32 bytes.');
        error.code = 'ERR_AUTH_CONFIGURATION';
        throw error;
    }
    return new TextEncoder().encode(secret);
}

async function issueLocalToken(user) {
    const { SignJWT } = await getJose();
    const audience = process.env.LOCAL_JWT_AUDIENCE || 'grocery-db-backend';
    return new SignJWT({ username: user.username })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setIssuer(localIssuer())
        .setAudience(audience)
        .setSubject(user.id)
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(getLocalKey());
}

async function verifyToken(token) {
    const jose = await getJose();
    const unverifiedPayload = jose.decodeJwt(token);

    if (unverifiedPayload.iss === localIssuer()) {
        const { payload } = await jose.jwtVerify(token, getLocalKey(), {
            algorithms: ['HS256'],
            issuer: localIssuer(),
            audience: process.env.LOCAL_JWT_AUDIENCE || 'grocery-db-backend',
            clockTolerance: 5,
        });
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
            throw new Error('JWT subject is required.');
        }
        return { payload, provider: 'local' };
    }

    if (unverifiedPayload.iss === authentikIssuer()) {
        if (!remoteJwks) {
            const jwksUrl = process.env.AUTHENTIK_JWKS_URL
                || process.env.JWT_JWKS_URL
                || 'http://authentik-server:9000/application/o/grocery/jwks/';
            remoteJwks = jose.createRemoteJWKSet(new URL(jwksUrl));
        }
        const audience = (process.env.AUTHENTIK_AUDIENCE || process.env.JWT_AUDIENCE || 'grocery-sso')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean);
        const { payload } = await jose.jwtVerify(token, remoteJwks, {
            algorithms: ['RS256'],
            issuer: authentikIssuer(),
            audience,
            clockTolerance: 5,
        });
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
            throw new Error('JWT subject is required.');
        }
        return { payload, provider: 'authentik' };
    }

    const error = new Error('JWT issuer is not trusted.');
    error.code = 'ERR_AUTH_INVALID_TOKEN';
    throw error;
}

module.exports = { issueLocalToken, verifyToken };
