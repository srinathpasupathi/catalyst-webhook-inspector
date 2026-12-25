'use strict';
// Runs the function on your own machine with the fake Data Store from the tests. Nothing reaches Catalyst.
const http = require('node:http');
const crypto = require('node:crypto');
const { startFakeCatalyst, catalystHeaders } = require('../test/fake-catalyst');

const KEY = 'local';
process.env.OWNER_KEY_HASH = crypto.createHash('sha256').update(KEY).digest('hex');

startFakeCatalyst().then(() => {
  const inspector = require('../functions/inspector');
  const port = Number(process.env.PORT) || 3000;
  http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders, { 'x-forwarded-for': req.socket.remoteAddress.replace('::ffff:', '') });
    inspector(req, res);
  }).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/ with owner key "${KEY}". Everything is gone when this stops.`));
});
