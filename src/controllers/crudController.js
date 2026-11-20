const { createCrudRepository } = require('../repositories/crudRepository');

class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function validateBody(body, allowedColumns, requiredColumns = []) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ApiError(400, 'Request body must be a JSON object.');
    }

    const suppliedColumns = Object.keys(body);
    const unknownColumns = suppliedColumns.filter((column) => !allowedColumns.includes(column));
    if (unknownColumns.length > 0) {
        throw new ApiError(400, `Unknown or read-only field(s): ${unknownColumns.join(', ')}.`);
    }

    const missingColumns = requiredColumns.filter((column) => !Object.hasOwn(body, column));
    if (missingColumns.length > 0) {
        throw new ApiError(400, `Missing required field(s): ${missingColumns.join(', ')}.`);
    }

    if (suppliedColumns.length === 0) {
        throw new ApiError(400, 'Request body must include at least one writable field.');
    }

    return body;
}

function keysFromRequest(resource, req) {
    return Object.fromEntries(resource.keyColumns.map((column, index) => [column, req.params[resource.keyParams[index]]]));
}

function itemPath(resource, record) {
    return resource.keyParams
        .map((param, index) => encodeURIComponent(String(record[resource.keyColumns[index]])))
        .join('/');
}

function createCrudController(resource) {
    const repository = createCrudRepository(resource);
    const itemRoute = resource.keyParams.map((param) => `:${param}`).join('/');

    return {
        itemRoute,

        async list(req, res) {
            const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
            const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
            if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
                throw new ApiError(400, 'limit must be between 1 and 100 and offset must be a non-negative integer.');
            }
            const rows = await repository.list(limit, offset);
            return res.json({ data: rows, limit, offset });
        },

        async get(req, res) {
            const row = await repository.get(keysFromRequest(resource, req));
            if (!row) {
                throw new ApiError(404, 'Record not found.');
            }
            return res.json({ data: row });
        },

        async create(req, res) {
            const values = validateBody(req.body, resource.insertColumns, resource.requiredOnCreate);
            const row = await repository.create(values);
            return res.status(201)
                .location(`${req.baseUrl}/${itemPath(resource, row)}`)
                .json({ data: row });
        },

        async replace(req, res) {
            const values = validateBody(req.body, resource.updateColumns, resource.updateColumns);
            const row = await repository.update(keysFromRequest(resource, req), values);
            if (!row) {
                throw new ApiError(404, 'Record not found.');
            }
            return res.json({ data: row });
        },

        async patch(req, res) {
            const values = validateBody(req.body, resource.updateColumns);
            const row = await repository.update(keysFromRequest(resource, req), values);
            if (!row) {
                throw new ApiError(404, 'Record not found.');
            }
            return res.json({ data: row });
        },

        async remove(req, res) {
            const deleted = await repository.delete(keysFromRequest(resource, req));
            if (!deleted) {
                throw new ApiError(404, 'Record not found.');
            }
            return res.status(204).end();
        },
    };
}

module.exports = { ApiError, createCrudController };
