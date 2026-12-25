'use strict';
const crypto = require('node:crypto');
const http = require('node:http');
const { startFakeCatalyst, catalystHeaders } = require('./fake-catalyst');

const KEY = 'owner-key-for-tests';

// The inspector on a local port, with the headers that Catalyst adds to each request.
async function startInspector() {
  process.env.OWNER_KEY_HASH = crypto.createHash('sha256').update(KEY).digest('hex');
  const fake = await startFakeCatalyst();
  const inspector = require('../functions/inspector');
  const app = { fake, platform: catalystHeaders, forwardedFor: '203.0.113.7', errors: [] };
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, app.platform, { 'x-forwarded-for': [req.headers['x-forwarded-for'], app.forwardedFor].filter(Boolean).join(', ') });
    inspector(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  app.base = `http://127.0.0.1:${server.address().port}`;
  const realError = console.error;
  console.error = (...args) => app.errors.push(args.join(' '));

  app.reset = () => {
    fake.reset();
    app.platform = catalystHeaders;
    app.errors.length = 0;
    process.env.EXTRA_HEADERS = '';
    delete process.env.KEEP_HOURS;
  };
  app.api = async (method, path, body, key = KEY) => {
    const res = await fetch(`${app.base}/api/${path}`, { method, headers: { 'x-owner-key': key }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  app.newInbox = async (fields) => (await app.api('POST', 'inboxes', { name: 'Test', ...fields })).body.inbox;
  app.send = (inbox, rest = '', options = {}) => fetch(app.base + inbox.receive_path + rest, { method: 'POST', ...options });
  app.list = async (inbox) => (await app.api('GET', `inboxes/${inbox.id}/requests`)).body.requests;
  app.detail = async (inbox, id) => (await app.api('GET', `inboxes/${inbox.id}/requests/${id}`)).body.request;
  app.last = async (inbox) => app.detail(inbox, (await app.list(inbox))[0].id);
  app.stop = async () => {
    console.error = realError;
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    await fake.stop();
  };
  return app;
}

module.exports = { startInspector, KEY };
