const express = require('express');
const rateLimit = require('express-rate-limit');
const { createAuthController } = require('../controllers/authController');
const { authenticate } = require('../middleware/authenticate');
const { resolveUser } = require('../middleware/resolveUser');

const router = express.Router();
const controller = createAuthController();
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many authentication attempts. Try again later.' }),
});

router.post('/register', authLimiter, controller.register);
router.post('/login', authLimiter, controller.login);

router.get('/me', authenticate, resolveUser, controller.me);
router.patch('/me', authenticate, resolveUser, controller.updateMe);
router.patch('/me/password', authenticate, resolveUser, controller.changePassword);
router.delete('/me', authenticate, resolveUser, controller.deleteMe);

module.exports = router;
