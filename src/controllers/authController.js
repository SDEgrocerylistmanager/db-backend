const argon2 = require('argon2');
const { randomUUID } = require('node:crypto');
const userRepository = require('../repositories/userRepository');
const { issueLocalToken } = require('../security/tokens');

class AuthError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function requireObject(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AuthError(400, 'Request body must be a JSON object.');
    }
}

function normalizeUsername(value) {
    if (typeof value !== 'string') {
        throw new AuthError(400, 'username must be a string.');
    }
    const username = value.trim().toLowerCase();
    if (username.length < 3 || username.length > 64 || !/^[a-z0-9_.-]+$/.test(username)) {
        throw new AuthError(400, 'username must be 3–64 characters using letters, numbers, dot, underscore, or hyphen.');
    }
    if (username.startsWith('authentik:')) {
        throw new AuthError(400, 'The authentik: username prefix is reserved.');
    }
    return username;
}

function validatePassword(value, fieldName = 'password') {
    if (typeof value !== 'string' || Buffer.byteLength(value) > 1024) {
        throw new AuthError(400, `${fieldName} must be a string no longer than 1024 bytes.`);
    }
    if (value.length < 8) {
        throw new AuthError(400, `${fieldName} must contain at least 8 characters.`);
    }
    return value;
}

function normalizeEmail(value) {
    if (value === undefined || value === null || value === '') {
        return null;
    }
    if (typeof value !== 'string') {
        throw new AuthError(400, 'email must be a string or null.');
    }
    const email = value.trim().toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new AuthError(400, 'email must be a valid email address.');
    }
    return email;
}

// Telegram chat ids are integers (negative for groups); stored as text. null unlinks Telegram.
function normalizeTelegramChatId(value) {
    if (value === null) {
        return null;
    }
    const chatId = Number.isSafeInteger(value) ? String(value) : value;
    if (typeof chatId !== 'string' || !/^-?\d{1,20}$/.test(chatId.trim())) {
        throw new AuthError(400, 'telegram_chat_id must be a string of digits or null.');
    }
    return chatId.trim();
}

function publicUser(user) {
    return {
        id: user.id,
        username: user.username,
        email: user.email,
        telegram_chat_id: user.telegram_chat_id,
    };
}

async function credentialsResponse(res, status, user) {
    const token = await issueLocalToken(user);
    return res.status(status).json({ data: publicUser(user), token });
}

function createAuthController() {
    return {
        async register(req, res) {
            requireObject(req.body);
            const allowed = ['username', 'password', 'email'];
            const unknown = Object.keys(req.body).filter((key) => !allowed.includes(key));
            if (unknown.length > 0) {
                throw new AuthError(400, `Unknown field(s): ${unknown.join(', ')}.`);
            }

            const username = normalizeUsername(req.body.username);
            const password = validatePassword(req.body.password);
            const email = normalizeEmail(req.body.email);
            const user = {
                id: randomUUID(),
                username,
                email,
                telegram_chat_id: null,
            };
            const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
            const token = await issueLocalToken(user);
            const created = await userRepository.createLocalUser({
                ...user,
                passwordHash,
            });

            return res.status(201).json({ data: publicUser(created), token });
        },

        async login(req, res) {
            requireObject(req.body);
            const identifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim() : '';
            const password = typeof req.body.password === 'string' ? req.body.password : '';
            if (!identifier || !password || Buffer.byteLength(password) > 1024) {
                throw new AuthError(400, 'identifier and password are required.');
            }

            const matches = await userRepository.findByLoginIdentifier(identifier);
            let authenticatedUser = null;
            for (const candidate of matches) {
                if (!candidate.password_hash) continue;
                try {
                    if (await argon2.verify(candidate.password_hash, password)) {
                        authenticatedUser = candidate;
                        break;
                    }
                } catch {
                    // Ignore credentials that predate Argon2; do not leak which account matched.
                }
            }
            if (!authenticatedUser) {
                return res.status(401).json({ error: 'Invalid identifier or password.' });
            }
            return credentialsResponse(res, 200, authenticatedUser);
        },

        async me(req, res) {
            return res.json({ data: req.user });
        },

        async updateMe(req, res) {
            requireObject(req.body);
            const fields = {};
            const allowed = ['username', 'email', 'telegram_chat_id'];
            const unknown = Object.keys(req.body).filter((key) => !allowed.includes(key));
            if (unknown.length > 0) {
                throw new AuthError(400, `Unknown field(s): ${unknown.join(', ')}.`);
            }
            if (Object.hasOwn(req.body, 'username')) {
                fields.username = normalizeUsername(req.body.username);
            }
            if (Object.hasOwn(req.body, 'email')) {
                fields.email = normalizeEmail(req.body.email);
            }
            if (Object.hasOwn(req.body, 'telegram_chat_id')) {
                fields.telegram_chat_id = normalizeTelegramChatId(req.body.telegram_chat_id);
            }
            if (Object.keys(fields).length === 0) {
                throw new AuthError(400, 'At least one profile field is required.');
            }

            const updated = await userRepository.updateProfile(req.user.id, fields);
            return res.json({ data: publicUser(updated) });
        },

        async changePassword(req, res) {
            requireObject(req.body);
            const currentPassword = typeof req.body.current_password === 'string' ? req.body.current_password : '';
            if (Buffer.byteLength(currentPassword) > 1024) {
                throw new AuthError(400, 'current_password must be no longer than 1024 bytes.');
            }
            const newPassword = validatePassword(req.body.new_password, 'new_password');
            const unknown = Object.keys(req.body).filter((key) => !['current_password', 'new_password'].includes(key));
            if (unknown.length > 0 || !currentPassword) {
                throw new AuthError(400, 'current_password and new_password are required.');
            }

            const account = await userRepository.findById(req.user.id);
            if (!account?.password_hash) {
                throw new AuthError(409, 'This account uses Authentik credentials; change its password with the identity provider.');
            }
            if (!await argon2.verify(account.password_hash, currentPassword)) {
                throw new AuthError(401, 'Current password is incorrect.');
            }
            if (await argon2.verify(account.password_hash, newPassword)) {
                throw new AuthError(400, 'new_password must differ from the current password.');
            }

            const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
            await userRepository.updatePasswordHash(req.user.id, passwordHash);
            return res.status(204).end();
        },

        async deleteMe(req, res) {
            await userRepository.deleteById(req.user.id, req.authProvider);
            return res.status(204).end();
        },
    };
}

module.exports = { createAuthController };
