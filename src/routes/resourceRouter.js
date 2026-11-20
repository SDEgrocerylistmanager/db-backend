const express = require('express');
const { createCrudController } = require('../controllers/crudController');

function createResourceRouter(resource) {
    const router = express.Router();
    const controller = createCrudController(resource);

    router.route('/')
        .get(controller.list)
        .post(controller.create);

    router.route(`/${controller.itemRoute}`)
        .get(controller.get)
        .put(controller.replace)
        .patch(controller.patch)
        .delete(controller.remove);

    return router;
}

module.exports = { createResourceRouter };
