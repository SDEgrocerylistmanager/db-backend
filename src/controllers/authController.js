const userRepository = require('../repositories/userRepository');

class AuthError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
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

function createAuthController() {
    return {
        async me(req, res) {
            return res.json({ data: req.user });
        },

        // The only writable profile field: identity (username, email) belongs to Authentik.
        async updateMe(req, res) {
            const body = req.body;
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                throw new AuthError(400, 'Request body must be a JSON object.');
            }
            const unknown = Object.keys(body).filter((key) => key !== 'telegram_chat_id');
            if (unknown.length > 0) {
                throw new AuthError(400, `Unknown field(s): ${unknown.join(', ')}.`);
            }
            if (!Object.hasOwn(body, 'telegram_chat_id')) {
                throw new AuthError(400, 'telegram_chat_id is required.');
            }

            const updated = await userRepository.updateProfile(req.user.id, {
                telegram_chat_id: normalizeTelegramChatId(body.telegram_chat_id),
            });
            return res.json({ data: updated });
        },

        // Deletes the account and, by cascade, its lists, items and product history.
        // The Authentik login is deleted separately (by the browser, through the SSO service).
        async deleteMe(req, res) {
            await userRepository.deleteById(req.user.id);
            return res.status(204).end();
        },
    };
}

module.exports = { createAuthController };
