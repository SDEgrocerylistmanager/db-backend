const itemRepository = require('../repositories/listItemRepository');
const { ListError, parsePage } = require('./listController');

function createProductHistoryController() {
    return {
        async list(req, res) {
            const { limit, offset } = parsePage(req.query);
            const data = await itemRepository.suggestionsForOwner(req.user.id, limit, offset);
            return res.json({ data, limit, offset });
        },

        async get(req, res) {
            const data = await itemRepository.suggestionForOwner(req.params.productId, req.user.id);
            if (!data) throw new ListError(404, 'Product suggestion not found.');
            return res.json({ data });
        },
    };
}

module.exports = { createProductHistoryController };
