const express = require('express');
const { resources } = require('../config/resources');
const { createResourceRouter } = require('./resourceRouter');
const { createListController } = require('../controllers/listController');
const { createListItemController } = require('../controllers/listItemController');
const { createProductHistoryController } = require('../controllers/productHistoryController');

const router = express.Router();

for (const resource of Object.values(resources)) {
    router.use(`/${resource.path}`, createResourceRouter(resource));
}

const lists = express.Router();
const listController = createListController();
const itemController = createListItemController();

lists.route('/')
    .get(listController.list)
    .post(listController.create);
lists.route('/:listId')
    .get(listController.get)
    .put(listController.replace)
    .patch(listController.patch)
    .delete(listController.remove);
lists.route('/:listId/items')
    .get(itemController.list)
    .post(itemController.create);
lists.route('/:listId/items/:itemId')
    .get(itemController.get)
    .put(itemController.replace)
    .patch(itemController.patch)
    .delete(itemController.remove);

const history = express.Router();
const historyController = createProductHistoryController();
history.get('/', historyController.list);
history.get('/:productId', historyController.get);

router.use('/lists', lists);
router.use('/product-history', history);

module.exports = router;
