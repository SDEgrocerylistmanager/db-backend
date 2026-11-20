const listRepository = require('../repositories/listRepository');

class ListError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function parsePage(query) {
    const limit = query.limit === undefined ? 100 : Number(query.limit);
    const offset = query.offset === undefined ? 0 : Number(query.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
        throw new ListError(400, 'limit must be between 1 and 100 and offset must be a non-negative integer.');
    }
    return { limit, offset };
}

function validateListName(body, required) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ListError(400, 'Request body must be a JSON object.');
    }
    const keys = Object.keys(body);
    if (keys.some((key) => key !== 'list_name')) {
        throw new ListError(400, 'Only list_name may be supplied.');
    }
    if (!Object.hasOwn(body, 'list_name')) {
        if (required) throw new ListError(400, 'list_name is required.');
        throw new ListError(400, 'At least one writable field is required.');
    }
    if (typeof body.list_name !== 'string' || body.list_name.trim().length === 0) {
        throw new ListError(400, 'list_name must be a non-empty string.');
    }
    return body.list_name.trim();
}

function createListController() {
    return {
        async list(req, res) {
            const { limit, offset } = parsePage(req.query);
            const data = await listRepository.listForOwner(req.user.id, limit, offset);
            return res.json({ data, limit, offset });
        },

        async create(req, res) {
            const listName = validateListName(req.body, true);
            const data = await listRepository.create(req.user.id, listName);
            return res.status(201).location(`/api/v1/lists/${data.id}`).json({ data });
        },

        async get(req, res) {
            const data = await listRepository.getForOwner(req.params.listId, req.user.id);
            if (!data) throw new ListError(404, 'List not found.');
            return res.json({ data });
        },

        async replace(req, res) {
            const listName = validateListName(req.body, true);
            const data = await listRepository.rename(req.params.listId, req.user.id, listName);
            if (!data) throw new ListError(404, 'List not found.');
            return res.json({ data });
        },

        async patch(req, res) {
            const listName = validateListName(req.body, false);
            const data = await listRepository.rename(req.params.listId, req.user.id, listName);
            if (!data) throw new ListError(404, 'List not found.');
            return res.json({ data });
        },

        async remove(req, res) {
            const deleted = await listRepository.deleteForOwner(req.params.listId, req.user.id);
            if (!deleted) throw new ListError(404, 'List not found.');
            return res.status(204).end();
        },

    };
}

module.exports = { createListController, ListError, parsePage };
