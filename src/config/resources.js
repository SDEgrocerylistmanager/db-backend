const resources = {
    categories: {
        path: 'categories',
        table: 'categories',
        keyColumns: ['name'],
        keyParams: ['name'],
        columns: {
            name: { type: 'string', description: 'Category name.', minLength: 1 },
        },
        insertColumns: ['name'],
        updateColumns: ['name'],
        requiredOnCreate: ['name'],
        responseColumns: ['name'],
    },
    products: {
        path: 'products',
        table: 'products',
        keyColumns: ['id'],
        keyParams: ['id'],
        columns: {
            id: { type: 'integer', format: 'int64', description: 'Generated product identifier.', readOnly: true },
            name: { type: 'string', description: 'Product name.', minLength: 1 },
            category: { type: ['string', 'null'], description: 'Category name, or null.' },
            created_at: { type: 'string', format: 'date-time', description: 'Creation timestamp set by the database.', readOnly: true },
        },
        insertColumns: ['name', 'category'],
        updateColumns: ['name', 'category'],
        requiredOnCreate: ['name'],
        responseColumns: ['id', 'name', 'category', 'created_at'],
    },
};

module.exports = { resources };
