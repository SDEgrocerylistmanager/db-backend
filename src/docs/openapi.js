const { resources } = require('../config/resources');

function ref(name) {
    return { $ref: `#/components/schemas/${name}` };
}

function schemaForColumns(resource, columns, required = []) {
    const properties = {};
    for (const column of columns) {
        const metadata = resource.columns[column];
        const schema = {
            type: metadata.type,
            description: metadata.description,
        };
        if (metadata.format) schema.format = metadata.format;
        if (metadata.minLength !== undefined) schema.minLength = metadata.minLength;
        if (metadata.minimum !== undefined) schema.minimum = metadata.minimum;
        if (metadata.readOnly) schema.readOnly = true;
        if (metadata.writeOnly) schema.writeOnly = true;
        properties[column] = schema;
    }

    const schema = { type: 'object', properties, additionalProperties: false };
    if (required.length > 0) schema.required = required;
    return schema;
}

function jsonResponse(schema, description = 'Successful response.') {
    return {
        description,
        content: {
            'application/json': {
                schema: {
                    type: 'object',
                    required: ['data'],
                    properties: { data: schema },
                },
            },
        },
    };
}

function resourceLabel(resource) {
    const words = resource.path.split('-');
    const last = words[words.length - 1];
    if (last.endsWith('ies')) {
        words[words.length - 1] = `${last.slice(0, -3)}y`;
    } else if (last.endsWith('s') && !last.endsWith('ss')) {
        words[words.length - 1] = last.slice(0, -1);
    }
    return words.join('-');
}

function createOpenApiSpec({ serverUrl }) {
    const paths = {};
    const schemas = {
        Error: {
            type: 'object',
            required: ['error'],
            properties: { error: { type: 'string' } },
        },
    };

    for (const resource of Object.values(resources)) {
        const name = resource.path.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
        const itemPath = resource.keyParams.map((param) => `{${param}}`).join('/');
        const collectionPath = `/api/v1/${resource.path}`;
        const itemUrl = `${collectionPath}/${itemPath}`;
        const outputSchema = `${name}`;
        const inputSchema = `${name}Input`;
        const replaceSchema = `${name}Replace`;
        const patchSchema = `${name}Patch`;

        schemas[outputSchema] = schemaForColumns(resource, resource.responseColumns);
        schemas[inputSchema] = schemaForColumns(resource, resource.insertColumns, resource.requiredOnCreate);
        schemas[replaceSchema] = schemaForColumns(resource, resource.updateColumns, resource.updateColumns);
        schemas[patchSchema] = schemaForColumns(resource, resource.updateColumns);

        const keyParameters = resource.keyParams.map((param, index) => ({
            name: param,
            in: 'path',
            required: true,
            description: `Value of ${resource.keyColumns[index]}.`,
            schema: {
                type: resource.columns[resource.keyColumns[index]].type,
                ...(resource.columns[resource.keyColumns[index]].format
                    ? { format: resource.columns[resource.keyColumns[index]].format }
                    : {}),
            },
        }));

        paths[collectionPath] = {
            get: {
                tags: [name],
                summary: `List ${resource.path}`,
                operationId: `list${name}`,
                parameters: [
                    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 100 } },
                    { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
                ],
                responses: {
                    200: {
                        description: 'A page of records.',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['data', 'limit', 'offset'],
                                    properties: {
                                        data: { type: 'array', items: ref(outputSchema) },
                                        limit: { type: 'integer' },
                                        offset: { type: 'integer' },
                                    },
                                },
                            },
                        },
                    },
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
            post: {
                tags: [name],
                summary: `Create ${resourceLabel(resource)}`,
                operationId: `create${name}`,
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: ref(inputSchema) } },
                },
                responses: {
                    201: jsonResponse(ref(outputSchema), 'Record created.'),
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    409: { $ref: '#/components/responses/Conflict' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
        };

        paths[itemUrl] = {
            get: {
                tags: [name],
                summary: `Get ${resourceLabel(resource)}`,
                operationId: `get${name}`,
                parameters: keyParameters,
                responses: {
                    200: jsonResponse(ref(outputSchema)),
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
            put: {
                tags: [name],
                summary: `Replace ${resourceLabel(resource)}`,
                operationId: `replace${name}`,
                parameters: keyParameters,
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: ref(replaceSchema) } },
                },
                responses: {
                    200: jsonResponse(ref(outputSchema), 'Record replaced.'),
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    409: { $ref: '#/components/responses/Conflict' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
            patch: {
                tags: [name],
                summary: `Update ${resourceLabel(resource)}`,
                operationId: `update${name}`,
                parameters: keyParameters,
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: ref(patchSchema) } },
                },
                responses: {
                    200: jsonResponse(ref(outputSchema), 'Record updated.'),
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    409: { $ref: '#/components/responses/Conflict' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
            delete: {
                tags: [name],
                summary: `Delete ${resourceLabel(resource)}`,
                operationId: `delete${name}`,
                parameters: keyParameters,
                responses: {
                    204: { description: 'Record deleted.' },
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    503: { $ref: '#/components/responses/VerificationUnavailable' },
                },
            },
        };
    }

    return {
        openapi: '3.1.0',
        info: {
            title: 'Grocery List Manager Database API',
            version: '1.0.0',
            description: 'JWT-protected REST CRUD API for the grocery list database.',
            license: { name: 'GNU General Public License v3.0', url: 'https://www.gnu.org/licenses/gpl-3.0.en.html' },
        },
        servers: [{ url: serverUrl }],
        security: [{ bearerAuth: [] }],
        tags: Object.values(resources).map((resource) => ({
            name: resource.path.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(''),
        })),
        paths,
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Authentik RS256 JWT. Use the token issued for this API.',
                },
            },
            schemas,
            responses: {
                BadRequest: {
                    description: 'The request is invalid or violates a database constraint.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
                Unauthorized: {
                    description: 'A valid bearer token is required.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
                VerificationUnavailable: {
                    description: 'The identity provider could not be reached to verify the token.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
                NotFound: {
                    description: 'No record matches the supplied key.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
                Conflict: {
                    description: 'A unique constraint was violated.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
            },
        },
    };
}

module.exports = { createOpenApiSpec };
