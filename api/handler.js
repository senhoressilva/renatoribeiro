const { createApp } = require('../server.cjs');
const app = createApp();
module.exports = app.listeners('request')[0];
