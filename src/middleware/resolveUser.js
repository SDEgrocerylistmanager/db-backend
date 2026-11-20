const userRepository = require('../repositories/userRepository');

async function resolveUser(req, res, next) {
    try {
        const user = req.authProvider === 'authentik'
            ? await userRepository.ensureAuthentikUser(req.auth.sub)
            : await userRepository.findById(req.auth.sub);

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
