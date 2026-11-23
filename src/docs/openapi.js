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

function dataListSchema(schemaRef) {
    return {
        type: 'object',
        required: ['data', 'limit', 'offset'],
        properties: {
            data: { type: 'array', items: ref(schemaRef) },
            limit: { type: 'integer' },
            offset: { type: 'integer' },
        },
    };
}

function pageParameters() {
    return [
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 100 } },
        { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
    ];
}

function requestBody(schemaName) {
    return {
        required: true,
        content: { 'application/json': { schema: ref(schemaName) } },
    };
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

    schemas.UserProfile = {
        type: 'object',
        required: ['id', 'username'],
        properties: {
            id: { type: 'string' },
            username: { type: 'string' },
            email: { type: ['string', 'null'], format: 'email' },
            telegram_chat_id: { type: ['string', 'null'] },
        },
    };
    schemas.RegisterRequest = {
        type: 'object', additionalProperties: false, required: ['username', 'password'],
        properties: {
            username: { type: 'string', minLength: 3, maxLength: 64 },
            email: { type: ['string', 'null'], format: 'email' },
            password: { type: 'string', format: 'password', minLength: 8, maxLength: 1024 },
        },
    };
    schemas.LoginRequest = {
        type: 'object', additionalProperties: false, required: ['identifier', 'password'],
        properties: {
            identifier: { type: 'string', description: 'Username or email address.' },
            password: { type: 'string', format: 'password' },
        },
    };
    schemas.ProfileUpdate = {
        type: 'object', additionalProperties: false, minProperties: 1,
        properties: {
            username: { type: 'string', minLength: 3, maxLength: 64 },
            email: { type: ['string', 'null'], format: 'email' },
            telegram_chat_id: {
                type: ['string', 'null'],
                pattern: '^-?\\d{1,20}$',
                description: 'Chat id the Telegram bot sends on /start; null unlinks Telegram.',
                example: '123456789',
            },
        },
    };
    schemas.PasswordUpdate = {
        type: 'object', additionalProperties: false, required: ['current_password', 'new_password'],
        properties: {
            current_password: { type: 'string', format: 'password' },
            new_password: { type: 'string', format: 'password', minLength: 8, maxLength: 1024 },
        },
    };
    schemas.AuthToken = {
        type: 'object', required: ['data', 'token'],
        properties: { data: ref('UserProfile'), token: { type: 'string', description: 'One-hour bearer token.' } },
    };
    schemas.List = {
        type: 'object', required: ['id', 'owner_id', 'list_name'],
        properties: {
            id: { type: 'integer', format: 'int64' },
            owner_id: { type: 'string', description: 'Always the authenticated user.' },
            list_name: { type: 'string' },
            last_ts: { type: ['string', 'null'], format: 'date-time' },
        },
    };
    schemas.ListNameInput = {
        type: 'object', additionalProperties: false, required: ['list_name'],
        properties: { list_name: { type: 'string', minLength: 1 } },
    };
    schemas.ListItem = {
        type: 'object', required: ['id', 'list_id', 'item_name', 'category', 'quantity', 'last_added_at'],
        properties: {
            id: { type: 'integer', format: 'int64' },
            list_id: { type: 'integer', format: 'int64' },
            item_name: { type: 'string' },
            category: { type: ['string', 'null'] },
            quantity: { type: 'number', minimum: 0 },
            last_added_at: { type: 'string', format: 'date-time' },
        },
    };
    schemas.ListItemInput = {
        type: 'object', additionalProperties: false, required: ['item_name'],
        properties: {
            item_name: { type: 'string', minLength: 1 },
            category: { type: ['string', 'null'] },
            quantity: { type: 'number', minimum: 0, default: 1 },
        },
    };
    schemas.ListItemReplace = {
        type: 'object', additionalProperties: false, required: ['item_name', 'category', 'quantity'],
        properties: {
            item_name: { type: 'string', minLength: 1 },
            category: { type: ['string', 'null'] },
            quantity: { type: 'number', minimum: 0 },
        },
    };
    schemas.ListItemPatch = {
        type: 'object', additionalProperties: false, minProperties: 1,
        properties: {
            item_name: { type: 'string', minLength: 1 },
            category: { type: ['string', 'null'] },
            quantity: { type: 'number', minimum: 0 },
        },
    };
    schemas.ProductSuggestion = {
        type: 'object', required: ['product_id', 'name', 'category', 'action_ts'],
        properties: {
            product_id: { type: 'integer', format: 'int64' },
            name: { type: 'string' },
            category: { type: ['string', 'null'] },
            action_ts: { type: 'string', format: 'date-time' },
        },
    };

    const authSuccess = {
        description: 'User profile and local bearer token.',
        content: { 'application/json': { schema: ref('AuthToken') } },
    };
    const idParameter = (name) => ({
        name, in: 'path', required: true,
        schema: { type: 'integer', format: 'int64' },
    });
    const errorResponses = {
        400: { $ref: '#/components/responses/BadRequest' },
        401: { $ref: '#/components/responses/Unauthorized' },
    };

    paths['/api/v1/auth/register'] = {
        post: {
            tags: ['Authentication'], summary: 'Register a local account', operationId: 'register', security: [],
            requestBody: requestBody('RegisterRequest'),
            responses: {
                201: authSuccess, ...errorResponses,
                409: { $ref: '#/components/responses/Conflict' },
                429: { $ref: '#/components/responses/TooManyRequests' },
                503: { $ref: '#/components/responses/VerificationUnavailable' },
            },
        },
    };
    paths['/api/v1/auth/login'] = {
        post: {
            tags: ['Authentication'], summary: 'Log in with username or email', operationId: 'login', security: [],
            requestBody: requestBody('LoginRequest'),
            responses: {
                200: authSuccess, ...errorResponses,
                429: { $ref: '#/components/responses/TooManyRequests' },
                503: { $ref: '#/components/responses/VerificationUnavailable' },
            },
        },
    };
    paths['/api/v1/auth/me'] = {
        get: {
            tags: ['Authentication'], summary: 'Get the current user', operationId: 'getCurrentUser',
            responses: { 200: jsonResponse(ref('UserProfile')), 401: errorResponses[401] },
        },
        patch: {
            tags: ['Authentication'], summary: 'Update the current user profile', operationId: 'updateCurrentUser',
            requestBody: requestBody('ProfileUpdate'),
            responses: {
                200: jsonResponse(ref('UserProfile')), ...errorResponses,
                409: { $ref: '#/components/responses/Conflict' },
            },
        },
        delete: {
            tags: ['Authentication'], summary: 'Delete the current user account', operationId: 'deleteCurrentUser',
            responses: { 204: { description: 'Account deleted and associated lists and history removed.' }, 401: errorResponses[401] },
        },
    };
    paths['/api/v1/auth/me/password'] = {
        patch: {
            tags: ['Authentication'], summary: 'Change the current local password', operationId: 'changePassword',
            requestBody: requestBody('PasswordUpdate'),
            responses: {
                204: { description: 'Password changed.' }, ...errorResponses,
                409: { $ref: '#/components/responses/Conflict' },
            },
        },
    };

    paths['/api/v1/lists'] = {
        get: {
            tags: ['Lists'], summary: 'List the current user’s lists', operationId: 'listOwnLists',
            parameters: pageParameters(),
            responses: { 200: { description: 'A page of the current user’s lists.', content: { 'application/json': { schema: dataListSchema('List') } } }, ...errorResponses },
        },
        post: {
            tags: ['Lists'], summary: 'Create a list for the current user', operationId: 'createList',
            requestBody: requestBody('ListNameInput'),
            responses: { 201: jsonResponse(ref('List')), ...errorResponses },
        },
    };
    paths['/api/v1/lists/{listId}'] = {
        get: {
            tags: ['Lists'], summary: 'Get one of the current user’s lists', operationId: 'getOwnList', parameters: [idParameter('listId')],
            responses: { 200: jsonResponse(ref('List')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        put: {
            tags: ['Lists'], summary: 'Rename one of the current user’s lists', operationId: 'replaceOwnList', parameters: [idParameter('listId')],
            requestBody: requestBody('ListNameInput'),
            responses: { 200: jsonResponse(ref('List')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        patch: {
            tags: ['Lists'], summary: 'Rename one of the current user’s lists', operationId: 'updateOwnList', parameters: [idParameter('listId')],
            requestBody: requestBody('ListNameInput'),
            responses: { 200: jsonResponse(ref('List')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        delete: {
            tags: ['Lists'], summary: 'Delete one of the current user’s lists', operationId: 'deleteOwnList', parameters: [idParameter('listId')],
            responses: { 204: { description: 'List and its items deleted.' }, 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
    };
    paths['/api/v1/lists/{listId}/items'] = {
        get: {
            tags: ['List items'], summary: 'List items in one of the current user’s lists', operationId: 'listOwnListItems',
            parameters: [idParameter('listId'), ...pageParameters()],
            responses: { 200: { description: 'A page of the list’s items.', content: { 'application/json': { schema: dataListSchema('ListItem') } } }, ...errorResponses },
        },
        post: {
            tags: ['List items'], summary: 'Add an item to one of the current user’s lists', operationId: 'addOwnListItem',
            parameters: [idParameter('listId')], requestBody: requestBody('ListItemInput'),
            responses: {
                201: jsonResponse(ref('ListItem')), ...errorResponses,
                404: { $ref: '#/components/responses/NotFound' },
            },
        },
    };
    paths['/api/v1/lists/{listId}/items/{itemId}'] = {
        get: {
            tags: ['List items'], summary: 'Get an item in one of the current user’s lists', operationId: 'getOwnListItem',
            parameters: [idParameter('listId'), idParameter('itemId')],
            responses: { 200: jsonResponse(ref('ListItem')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        put: {
            tags: ['List items'], summary: 'Replace an item in one of the current user’s lists', operationId: 'replaceOwnListItem',
            parameters: [idParameter('listId'), idParameter('itemId')], requestBody: requestBody('ListItemReplace'),
            responses: { 200: jsonResponse(ref('ListItem')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        patch: {
            tags: ['List items'], summary: 'Modify an item in one of the current user’s lists', operationId: 'updateOwnListItem',
            parameters: [idParameter('listId'), idParameter('itemId')], requestBody: requestBody('ListItemPatch'),
            responses: { 200: jsonResponse(ref('ListItem')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
        delete: {
            tags: ['List items'], summary: 'Delete an item in one of the current user’s lists', operationId: 'deleteOwnListItem',
            parameters: [idParameter('listId'), idParameter('itemId')],
            responses: { 204: { description: 'Item deleted.' }, 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
    };
    paths['/api/v1/product-history'] = {
        get: {
            tags: ['Product history'], summary: 'Get the current user’s product suggestions', operationId: 'listOwnProductHistory',
            parameters: pageParameters(),
            responses: { 200: { description: 'Recent products added by the current user.', content: { 'application/json': { schema: dataListSchema('ProductSuggestion') } } }, ...errorResponses },
        },
    };
    paths['/api/v1/product-history/{productId}'] = {
        get: {
            tags: ['Product history'], summary: 'Get one of the current user’s product suggestions', operationId: 'getOwnProductHistory',
            parameters: [idParameter('productId')],
            responses: { 200: jsonResponse(ref('ProductSuggestion')), 400: errorResponses[400], 401: errorResponses[401], 404: { $ref: '#/components/responses/NotFound' } },
        },
    };

    return {
        openapi: '3.1.0',
        info: {
            title: 'Grocery List Manager Database API',
            version: '1.0.0',
            description: 'REST CRUD API accepting local HS256 JWTs and Authentik RS256 JWTs. Lists, list items, and product history are scoped to the authenticated user.',
            license: { name: 'GNU General Public License v3.0', url: 'https://www.gnu.org/licenses/gpl-3.0.en.html' },
        },
        servers: [{ url: serverUrl }],
        security: [{ bearerAuth: [] }],
        tags: [
            { name: 'Authentication' },
            ...Object.values(resources).map((resource) => ({
                name: resource.path.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(''),
            })),
            { name: 'Lists' },
            { name: 'List items' },
            { name: 'Product history' },
        ],
        paths,
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    bearerFormat: 'JWT',
                    description: 'Use a local token returned by /auth/login or an accepted Authentik RS256 access token.',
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
                TooManyRequests: {
                    description: 'Too many requests.',
                    content: { 'application/json': { schema: ref('Error') } },
                },
            },
        },
    };
}

module.exports = { createOpenApiSpec };
