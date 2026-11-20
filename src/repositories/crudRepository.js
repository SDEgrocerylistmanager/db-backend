const { pool } = require('../config/database');

function quoteIdentifier(identifier) {
    return `"${identifier.replaceAll('"', '""')}"`;
}

function columnList(columns) {
    return columns.map(quoteIdentifier).join(', ');
}

function whereClause(columns, startAt = 1) {
    return columns.map((column, index) => `${quoteIdentifier(column)} = $${startAt + index}`).join(' AND ');
}

function createCrudRepository(resource) {
    const table = quoteIdentifier(resource.table);
    const selectedColumns = columnList(resource.responseColumns);

    return {
        async list(limit, offset) {
            const orderBy = columnList(resource.keyColumns);
            const result = await pool.query(
                `SELECT ${selectedColumns} FROM ${table} ORDER BY ${orderBy} LIMIT $1 OFFSET $2`,
                [limit, offset],
            );
            return result.rows;
        },

        async get(keys) {
            const values = resource.keyColumns.map((column) => keys[column]);
            const result = await pool.query(
                `SELECT ${selectedColumns} FROM ${table} WHERE ${whereClause(resource.keyColumns)}`,
                values,
            );
            return result.rows[0] || null;
        },

        async create(values) {
            const columns = Object.keys(values);
            const placeholders = columns.map((column, index) => `$${index + 1}`).join(', ');
            const result = await pool.query(
                `INSERT INTO ${table} (${columnList(columns)}) VALUES (${placeholders}) RETURNING ${selectedColumns}`,
                columns.map((column) => values[column]),
            );
            return result.rows[0];
        },

        async update(keys, values) {
            const columns = Object.keys(values);
            const assignments = columns.map((column, index) => `${quoteIdentifier(column)} = $${index + 1}`).join(', ');
            const keyValues = resource.keyColumns.map((column) => keys[column]);
            const result = await pool.query(
                `UPDATE ${table} SET ${assignments} WHERE ${whereClause(resource.keyColumns, columns.length + 1)} RETURNING ${selectedColumns}`,
                [...columns.map((column) => values[column]), ...keyValues],
            );
            return result.rows[0] || null;
        },

        async delete(keys) {
            const values = resource.keyColumns.map((column) => keys[column]);
            const result = await pool.query(
                `DELETE FROM ${table} WHERE ${whereClause(resource.keyColumns)} RETURNING ${columnList(resource.keyColumns)}`,
                values,
            );
            return result.rowCount > 0;
        },
    };
}

module.exports = { createCrudRepository };
