const express = require('express');
const { createAuthController } = require('../controllers/authController');
const { authenticate } = require('../middleware/authenticate');
const { resolveUser } = require('../middleware/resolveUser');

// Profile of the user behind the Authentik token. Accounts are created on the first
// authenticated request (see resolveUser): there is no registration or login here.
const router = express.Router();
const controller = createAuthController();

router.route('/me')
    .all(authenticate, resolveUser)
    .get(controller.me)
    .patch(controller.updateMe)
    .delete(controller.deleteMe);

module.exports = router;
