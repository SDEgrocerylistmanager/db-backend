const itemRepository = require('../repositories/listItemRepository');
const listRepository = require('../repositories/listRepository');
const { ListError, parsePage } = require('./listController');

const writableFields = ['item_name', 'category', 'quantity'];

function validateItem(body, { replace = false, create = false } = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ListError(400, 'Request body must be a JSON object.');
    }
    const keys = Object.keys(body);
    const unknown = keys.filter((key) => !writableFields.includes(key));
    if (unknown.length > 0) {
        throw new ListError(400, `Unknown or read-only field(s): ${unknown.join(', ')}.`);
    }
    if (keys.length === 0) {
        throw new ListError(400, 'At least one writable field is required.');
    }
    if (replace && writableFields.some((field) => !Object.hasOwn(body, field))) {
        throw new ListError(400, 'PUT requires item_name, category, and quantity.');
    }

    const values = { ...body };
    if (Object.hasOwn(values, 'item_name')) {
        if (typeof values.item_name !== 'string' || values.item_name.trim().length === 0) {
            throw new ListError(400, 'item_name must be a non-empty string.');
        }
        values.item_name = values.item_name.trim();
    }
    if (Object.hasOwn(values, 'category') && values.category !== null) {
        if (typeof values.category !== 'string' || values.category.trim().length === 0) {
            throw new ListError(400, 'category must be a non-empty string or null.');
        }
        values.category = values.category.trim();
    }
    if (Object.hasOwn(values, 'quantity')
        && (typeof values.quantity !== 'number' || !Number.isFinite(values.quantity) || values.quantity < 0)) {
        throw new ListError(400, 'quantity must be a non-negative number.');
    }
    if (create) {
        if (!Object.hasOwn(values, 'category')) values.category = null;
        if (!Object.hasOwn(values, 'quantity')) values.quantity = 1;
    }
    return values;
}

function createListItemController() {
    return {
        async list(req, res) {
            const { limit, offset } = parsePage(req.query);
            const list = await listRepository.getForOwner(req.params.listId, req.user.id);
            if (!list) throw new ListError(404, 'List not found.');
            const data = await itemRepository.listForOwner(req.params.listId, req.user.id, limit, offset);
            return res.json({ data, limit, offset });
        },

        async create(req, res) {
            const values = validateItem(req.body, { create: true });
            if (!Object.hasOwn(values, 'item_name')) {
                throw new ListError(400, 'item_name is required.');
            }
            const data = await itemRepository.createForOwner(req.params.listId, req.user.id, values);
            if (!data) throw new ListError(404, 'List not found.');
            return res.status(201)
                .location(`/api/v1/lists/${encodeURIComponent(req.params.listId)}/items/${data.id}`)
                .json({ data });
        },

        async get(req, res) {
            const data = await itemRepository.getForOwner(req.params.listId, req.params.itemId, req.user.id);
            if (!data) throw new ListError(404, 'List item not found.');
            return res.json({ data });
        },

        async replace(req, res) {
            const values = validateItem(req.body, { replace: true });
            const data = await itemRepository.updateForOwner(req.params.listId, req.params.itemId, req.user.id, values);
            if (!data) throw new ListError(404, 'List item not found.');
            return res.json({ data });
        },

        async patch(req, res) {
            const values = validateItem(req.body);
            const data = await itemRepository.updateForOwner(req.params.listId, req.params.itemId, req.user.id, values);
            if (!data) throw new ListError(404, 'List item not found.');
            return res.json({ data });
        },

        async remove(req, res) {
            const deleted = await itemRepository.deleteForOwner(req.params.listId, req.params.itemId, req.user.id);
            if (!deleted) throw new ListError(404, 'List item not found.');
            return res.status(204).end();
        },
    };
}

module.exports = { createListItemController, validateItem };
