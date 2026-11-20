const express = require('express');
const { resources } = require('../config/resources');
const { createResourceRouter } = require('./resourceRouter');

const router = express.Router();

for (const resource of Object.values(resources)) {
    router.use(`/${resource.path}`, createResourceRouter(resource));
}

module.exports = router;
