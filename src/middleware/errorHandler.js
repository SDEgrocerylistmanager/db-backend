function errorHandler(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }

    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Request body must contain valid JSON.' });
    }

    if (error.status && error.status >= 400 && error.status < 500) {
        return res.status(error.status).json({ error: error.message });
    }

    if (error.code === 'ERR_AUTH_CONFIGURATION') {
        return res.status(503).json({ error: 'Local authentication is not configured.' });
    }

    if (error.code === '23505') {
        return res.status(409).json({ error: 'A record with the same unique key already exists.' });
    }
    if (error.code === '23503') {
        return res.status(400).json({ error: 'A referenced record does not exist.' });
    }
    if (['23502', '23514', '22P02', '22003', '22007'].includes(error.code)) {
        return res.status(400).json({ error: 'The supplied values violate the database schema.' });
    }

    console.error('Unhandled API error:', error.message);
    return res.status(500).json({ error: 'Internal server error.' });
}

module.exports = { errorHandler };
