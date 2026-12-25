'use strict';
const crypto = require('node:crypto');
const { describeBody } = require('./body');
const { describeRequest, storeRequest, MAX_BODY, MAX_REQUESTS } = require('./capture');
const { httpError, describe } = require('./errors');
const { readExtra } = require('./headers');
const { newInbox, changeInbox } = require('./input');
const { CSP, PAGE } = require('./page');
const { createStore } = require('./store');

const MAX_INBOXES = 20;
const MAX_API_BODY = 16 * 1024;
const HOUR = 3_600_000;

const sha256 = (text) => crypto.createHash('sha256').update(text).digest();

module.exports = async (req, res) => {
  try {
    const receiving = /^\/in\/([^/?]*)(.*)$/s.exec(req.url);
    if (receiving) return await receive(req, res, receiving[1], receiving[2]);
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/' || pathname === '') return page(req, res);
    if (pathname.startsWith('/api/')) return await api(req, res, pathname.slice(5).split('/'));
    throw httpError(404, 'Not found');
  } catch (error) {
    if (error?.status) return json(res, error.status, { error: error.message }, error.headers);
    console.error(`inspector failed: ${describe(error)}`);
    return json(res, 503, { error: 'Not available right now, please try again' }, { 'Retry-After': '5' });
  }
};

// Public. Whoever has this address can send to the inbox, and nothing else.
async function receive(req, res, token, target) {
  if (!/^[0-9a-f]{48}$/.test(token)) throw httpError(404, 'Not found');
  const store = await createStore(req);
  const inbox = await store.inboxByToken(token);
  if (!inbox) throw httpError(404, 'Not found');
  const request = await describeRequest(req, target, { now: Date.now(), keepMs: keepHours() * HOUR, extra: readExtra(process.env.EXTRA_HEADERS) });
  await storeRequest(store, inbox.id, request);

  const { status, type, body } = inbox.reply;
  const empty = status === 204 || status === 205;
  return send(res, status, type, empty ? '' : body, { 'Content-Security-Policy': "default-src 'none'; sandbox" });
}

function keepHours() {
  const hours = Number(process.env.KEEP_HOURS || 24);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Error('KEEP_HOURS must be a whole number from 1 to 168');
  return hours;
}

function page(req, res) {
  if (req.method !== 'GET') throw httpError(405, 'Use GET', { Allow: 'GET' });
  return send(res, 200, 'text/html', PAGE, { 'Content-Security-Policy': CSP });
}

// Everything below needs the owner key. The page has no data in it until it has the key.
async function api(req, res, [area, id, sub, requestId, ...rest]) {
  requireOwner(req.headers['x-owner-key']);
  if (area !== 'inboxes' || rest.length || (sub !== undefined && sub !== 'requests')) throw httpError(404, 'Not found');
  for (const value of [id, requestId]) if (value !== undefined && !/^[0-9a-f]{32}$/.test(value)) throw httpError(404, 'Not found');
  const route = [req.method, id && 'inbox', sub, requestId && 'one'].filter(Boolean).join(' ');
  const now = Date.now();

  if (route === 'GET') {
    return json(res, 200, { inboxes: (await (await createStore(req)).listInboxes()).map(showInbox) });
  }
  if (route === 'POST') {
    const fields = newInbox(await readJson(req));
    const store = await createStore(req);
    // Two calls at the same moment can go one over this. That does no harm.
    if ((await store.listInboxes()).length >= MAX_INBOXES) throw httpError(409, `There are already ${MAX_INBOXES} inboxes. Delete one first`);
    const inbox = { id: crypto.randomBytes(16).toString('hex'), token: crypto.randomBytes(24).toString('hex'), createdAt: now, ...fields };
    await store.createInbox(inbox);
    return json(res, 201, { inbox: showInbox(await store.inboxById(inbox.id)) });
  }

  const change = route === 'POST inbox' ? changeInbox(await readJson(req)) : null;
  const store = await createStore(req);
  const inbox = id && (await store.inboxById(id));
  if (!inbox) throw httpError(404, 'No such inbox');

  switch (route) {
    case 'POST inbox':
      await store.changeInbox(inbox.rowId, change);
      return json(res, 200, { inbox: showInbox(await store.inboxById(id)) });
    case 'DELETE inbox':
      // The address goes first, so nothing new comes in. A request that is on its way can still
      // leave a row. The job removes it when it expires.
      await store.deleteInbox(inbox.rowId);
      await store.deleteRequests(id);
      return json(res, 200, { deleted: id });
    case 'GET inbox requests': {
      const requests = await store.listRequests(id, now);
      return json(res, 200, { inbox: showInbox(inbox), room_for: Math.max(0, MAX_REQUESTS - requests.length), requests: requests.map(showSummary) });
    }
    case 'DELETE inbox requests':
      await store.deleteRequests(id);
      return json(res, 200, { cleared: id });
    case 'GET inbox requests one': {
      const request = await store.getRequest(id, requestId, now);
      if (!request) throw httpError(404, 'No such request. It may have expired');
      const header = (wanted) => request.headers.find(([name]) => name === wanted)?.[1];
      return json(res, 200, { request: {
        ...showSummary(request),
        query: request.query,
        headers: request.headers,
        sender_ip: request.senderIp,
        body: describeBody(request.bytes, request.size, Math.min(request.size, MAX_BODY), header('content-type'), header('content-encoding')),
      } });
    }
    default:
      throw httpError(405, 'Method not allowed');
  }
}

const iso = (ms) => new Date(ms).toISOString();
const showInbox = ({ id, token, name, reply, createdAt }) => ({
  id, name, receive_path: `/in/${token}`, reply_status: reply.status, reply_type: reply.type, reply_body: reply.body, created_at: iso(createdAt),
});
const showSummary = ({ id, receivedAt, expiresAt, method, path, size }) => ({
  id, received_at: iso(receivedAt), expires_at: iso(expiresAt), method, path, size,
});

function requireOwner(given) {
  const expected = process.env.OWNER_KEY_HASH || '';
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('OWNER_KEY_HASH is not a SHA-256 hash, so nobody can sign in');
  if (typeof given !== 'string' || !crypto.timingSafeEqual(sha256(given), Buffer.from(expected, 'hex'))) {
    throw httpError(401, 'Wrong or missing owner key');
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_API_BODY) chunks.push(chunk);
  }
  if (size > MAX_API_BODY) throw httpError(413, 'Body is too large');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'Body is not valid JSON');
  }
}

const json = (res, status, body, headers) => send(res, status, 'application/json', JSON.stringify(body), headers);

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
    ...headers,
  });
  res.end(body);
}
