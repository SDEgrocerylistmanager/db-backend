const userRepository = require('../repositories/userRepository');

async function resolveUser(req, res, next) {
    try {
        // The first request of a new Authentik user creates their account
        const user = await userRepository.ensureAuthentikUser(req.auth.sub);

        if (!user) {
            return res.status(401).json({ error: 'The account associated with this token no longer exists.' });
        }

        const { id, username, email, telegram_chat_id } = user;
        req.user = { id, username, email, telegram_chat_id };
        return next();
    } catch (error) {
        return next(error);
    }
}

module.exports = { resolveUser };
