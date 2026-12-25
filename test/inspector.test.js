'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startInspector, KEY } = require('./helpers');
const { catalystHeaders } = require('./fake-catalyst');

let app;
before(async () => { app = await startInspector(); });
after(() => app.stop());
beforeEach(() => app.reset());

const rows = (table) => app.fake.tables[table].rows;
const isInsert = (table) => ({ method, url }) => method === 'POST' && url.endsWith(`/table/${table}/row`);

test('an inbox keeps method, path, query, headers and body, and gives its answer', async () => {
  const inbox = await app.newInbox({ reply_status: 202, reply_type: 'text/plain', reply_body: 'got it' });
  const res = await app.send(inbox, '/hooks/pay%20ment?a=1&a=2&empty', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'X-GitHub-Event': 'push' }, body: '{"n":12345678901234567890}' });
  assert.equal(res.status, 202);
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await res.text(), 'got it');

  const [summary] = await app.list(inbox);
  assert.deepEqual([summary.method, summary.path, summary.size], ['PUT', '/hooks/pay%20ment', 26]);
  const request = await app.detail(inbox, summary.id);
  assert.equal(request.query, 'a=1&a=2&empty');
  assert.equal(request.body.kind, 'json');
  assert.equal(request.body.text, '{"n":12345678901234567890}');
  assert.equal(request.sender_ip, '203.0.113.7');
  assert.ok(request.headers.some(([n, v]) => n === 'x-github-event' && v === 'push'));
});

test('the answer can be changed, and wrong answers are refused', async () => {
  const inbox = await app.newInbox();
  assert.equal(await (await app.send(inbox)).text(), '{"ok":true}');
  assert.equal((await app.api('POST', `inboxes/${inbox.id}`, { reply_status: 503, reply_body: '' })).body.inbox.reply_status, 503);
  const res = await app.send(inbox);
  assert.equal(res.status, 503);
  assert.equal(await res.text(), '');
  await app.api('POST', `inboxes/${inbox.id}`, { reply_status: 204 });
  assert.equal((await app.send(inbox)).status, 204);

  for (const bad of [{ reply_status: 302 }, { reply_status: 199 }, { reply_status: '200' }, { reply_type: 'text/html' }, { reply_body: 'x'.repeat(2001) },
    { reply_body: 1 }, { name: '' }, { name: 'x'.repeat(61) }, { inbox_id: 'x' }, {}, [], null]) {
    assert.equal((await app.api('POST', `inboxes/${inbox.id}`, bad)).status, 400, JSON.stringify(bad));
  }
});

test('the receiving address gives no access, and every owner route needs the key', async () => {
  const inbox = await app.newInbox();
  await app.send(inbox, '', { body: 'private' });
  const [{ id }] = await app.list(inbox);
  const token = inbox.receive_path.slice(4);
  const routes = [['GET', 'inboxes'], ['POST', 'inboxes'], ['POST', `inboxes/${inbox.id}`], ['DELETE', `inboxes/${inbox.id}`],
    ['GET', `inboxes/${inbox.id}/requests`], ['DELETE', `inboxes/${inbox.id}/requests`], ['GET', `inboxes/${inbox.id}/requests/${id}`]];
  app.fake.requests.length = 0;
  for (const [method, path] of routes) {
    for (const key of ['', 'wrong', token, inbox.id, process.env.OWNER_KEY_HASH]) {
      assert.equal((await app.api(method, path, method === 'POST' ? { name: 'x' } : undefined, key)).status, 401);
    }
  }
  assert.equal(app.fake.requests.length, 0);
  // The token is not the id of the inbox, and the id is not an address.
  assert.equal((await app.api('GET', `inboxes/${token}/requests`)).status, 404);
  assert.equal((await fetch(`${app.base}/in/${inbox.id}`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${app.base}${inbox.receive_path.toUpperCase().replace('/IN/', '/in/')}`, { method: 'POST' })).status, /[a-f]/.test(token) ? 404 : 200);
  assert.equal(rows('BinRequests').length, 1);
});

test('without a proper OWNER_KEY_HASH nobody gets in', async () => {
  const good = process.env.OWNER_KEY_HASH;
  try {
    for (const bad of ['', 'replace-with-sha256-of-the-owner-key', KEY]) {
      process.env.OWNER_KEY_HASH = bad;
      assert.equal((await app.api('GET', 'inboxes')).status, 503);
    }
  } finally {
    process.env.OWNER_KEY_HASH = good;
  }
});

test('headers from Catalyst and credentials are never stored, shown or logged', async () => {
  const inbox = await app.newInbox();
  app.platform = {
    ...catalystHeaders,
    'x-zc-made-up-token': 'user-credential-value',
    'x-zc-made-up-cookie': 'cookie-credential-value',
    'x-zc-something-new': 'new-platform-value',
    'zc-other': 'other-platform-value',
    'x-catalyst-trace': 'trace-platform-value',
    'x-zoho-thing': 'zoho-platform-value',
    'platform-unknown': 'unknown-platform-value',
    // A copy of a credential under a name that a rule allows.
    'x-webhook-copy': 'Bearer fake-admin-token',
  };
  await app.send(inbox, '', { headers: {
    authorization: 'Bearer sender-secret-1', cookie: 'a=sender-secret-2', 'x-api-key': 'sender-secret-3', 'x-gitlab-token': 'sender-secret-4',
    'x-webhook-secret': 'sender-secret-5', 'x-random-name': 'sender-other-6', 'x-hub-signature-256': 'sha256=abc', 'user-agent': 'Sender/1.0', 'content-type': 'text/plain' }, body: 'x' });
  const { headers } = await app.last(inbox);
  assert.deepEqual(headers.map(([name]) => name).sort().filter((n) => !/^(accept|accept-encoding|accept-language)$/.test(n)), ['content-type', 'user-agent', 'x-hub-signature-256']);
  const stored = JSON.stringify([app.fake.tables.BinRequests, app.fake.tables.BinBodyParts]);
  assert.doesNotMatch(stored, /credential-value|platform-value|fake-admin-token|sender-secret|sender-other|x-zc/i);

  app.fake.before = ({ reply }) => (reply(500, { error_code: 'INTERNAL', message: 'no' }), true);
  assert.equal((await app.send(inbox)).status, 503);
  assert.doesNotMatch(app.errors.join(), /credential-value|fake-admin-token/);
});

test('a copy of a credential is found when the credential header has more than one value', () => {
  const { keepHeaders } = require('../functions/inspector/headers');
  const kept = keepHeaders({ 'x-zc-admin-cred-token': 'something, credential-value', 'x-webhook-copy': 'credential-value', 'x-webhook-id': '7' });
  assert.deepEqual(kept, [['x-webhook-id', '7']]);
});

test('an SDK error that carries request headers is logged without them', async () => {
  const { describe } = require('../functions/inspector/errors');
  const error = { code: 'app/INVALID', message: 'Bad headers', value: { 'x-zc-admin-cred-token': 'credential-value' }, headers: 'credential-value' };
  assert.equal(describe(error), 'app/INVALID Bad headers');

  const inbox = await app.newInbox();
  app.platform = { 'x-zc-admin-cred-token': 'credential-value' }; // the SDK cannot start with this
  const res = await app.send(inbox);
  assert.equal(res.status, 503);
  assert.doesNotMatch(await res.text() + app.errors.join(), /credential-value/);
  assert.ok(app.errors.length);
});

test('EXTRA_HEADERS allows names of your own, but never a credential', async () => {
  process.env.EXTRA_HEADERS = 'X-My-Event, x-zc-admin-cred-token, authorization, x-my-token, cookie, x-zoho-x, bad name';
  const inbox = await app.newInbox();
  await app.send(inbox, '', { headers: { 'x-my-event': 'paid', authorization: 'a-secret', 'x-my-token': 'a-secret', cookie: 'a=a-secret', 'x-zoho-x': 'a-secret' } });
  const { headers } = await app.last(inbox);
  assert.ok(headers.some(([n, v]) => n === 'x-my-event' && v === 'paid'));
  assert.doesNotMatch(JSON.stringify(headers), /secret|cred|fake-admin/);
});

test('only the last address in x-forwarded-for is used', async () => {
  const inbox = await app.newInbox();
  await app.send(inbox, '', { headers: { 'x-forwarded-for': '198.51.100.1, 198.51.100.2' } });
  const request = await app.last(inbox);
  assert.equal(request.sender_ip, '203.0.113.7');
  assert.doesNotMatch(JSON.stringify(request), /198\.51/);
});

test('empty, binary, wrong JSON and odd text bodies', async () => {
  const inbox = await app.newInbox();
  const body = async (bytes, type) => {
    await app.api('DELETE', `inboxes/${inbox.id}/requests`);
    assert.equal((await app.send(inbox, '', { body: bytes, headers: type ? { 'content-type': type } : {} })).status, 200);
    return (await app.last(inbox)).body;
  };
  assert.deepEqual([(await body(undefined)).kind, (await body(undefined)).size], ['empty', 0]);
  const binary = Buffer.from([0, 255, 254, 13, 10, 200]);
  const stored = await body(binary, 'image/png');
  assert.deepEqual([stored.kind, stored.text, Buffer.from(stored.base64, 'base64').equals(binary)], ['binary', null, true]);
  const wrong = await body('{"a":', 'application/json; charset=utf-8');
  assert.deepEqual([wrong.kind, wrong.text], ['text', '{"a":']);
  assert.match(wrong.json_error, /not valid JSON/);
  assert.match((await body(binary, 'application/problem+json')).json_error, /not valid JSON/);
  assert.equal((await body('{}', 'application/vnd.x+json')).kind, 'json');
  const zipped = require('node:zlib').gzipSync('{}');
  await app.api('DELETE', `inboxes/${inbox.id}/requests`);
  await app.send(inbox, '', { body: zipped, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
  const packed = (await app.last(inbox)).body;
  assert.deepEqual([packed.kind, packed.json_error, Buffer.from(packed.base64, 'base64').equals(zipped)], ['binary', null, true]);
  assert.equal((await body('\u{1f44b} ünï\r\n', 'text/plain')).text, '\u{1f44b} ünï\r\n');
  assert.equal((await body('\ufeffx', 'text/plain')).text, '\ufeffx');
  assert.equal((await body('esc \u001b[2J', 'text/plain')).kind, 'binary');
});

test('a body at the limit is whole, and a larger one is cut and says so', async () => {
  const inbox = await app.newInbox();
  await app.send(inbox, '', { body: 'a'.repeat(59_999) + 'z' });
  let { body } = await app.last(inbox);
  assert.deepEqual([body.size, body.kept, body.cut, body.missing, body.text.endsWith('z')], [60_000, 60_000, false, false, true]);
  await app.api('DELETE', `inboxes/${inbox.id}/requests`);
  await app.send(inbox, '', { body: 'b'.repeat(300_000), headers: { 'content-type': 'application/json' } });
  ({ body } = await app.last(inbox));
  assert.deepEqual([body.size, body.kept, body.cut, body.missing, body.json_error], [300_000, 60_000, true, false, null]);
});

test('a body part that is not there is reported, not hidden', async () => {
  const inbox = await app.newInbox();
  await app.send(inbox, '', { body: 'a'.repeat(20_000) });
  rows('BinBodyParts').pop();
  assert.equal((await app.last(inbox)).body.missing, true);
});

test('very long addresses and very many headers', async () => {
  const inbox = await app.newInbox();
  assert.equal((await app.send(inbox, `/${'x'.repeat(8000)}`)).status, 414);
  assert.equal(rows('BinRequests').length, 0);
  const headers = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`x-webhook-h${i}`, String.fromCharCode(233).repeat(300)]));
  assert.equal((await app.send(inbox, '/ok', { headers })).status, 200);
  const stored = rows('BinRequests')[0].req_headers;
  assert.ok(stored.length <= 10_000 && stored.length > 5000);
  assert.ok((await app.last(inbox)).headers.length >= 4);
});

test('raw bytes in an address become %XX', async () => {
  // Node refuses such a request itself today, so this calls the function directly.
  const { describeRequest } = require('../functions/inspector/capture');
  const req = Object.assign(require('node:stream').Readable.from([]), { method: 'GET', headers: {} });
  const request = await describeRequest(req, '/\u00e9 x?q=\u00c3\u00a9', { now: 1, keepMs: 1 });
  assert.deepEqual([request.path, request.query], ['/%e9%20x', 'q=%c3%a9']);
});

test('80 overlapping requests: 50 are kept, never more, and the others get a 429', { timeout: 60000 }, async () => {
  for (let round = 0; round < 3; round++) {
    const inbox = await app.newInbox();
    const answers = await Promise.all(Array.from({ length: 80 }, (_, i) => app.send(inbox, `/${i}`, { body: `body ${i}` }).then((r) => r.status)));
    const count = (status) => answers.filter((s) => s === status).length;
    const kept = rows('BinRequests').filter((r) => r.inbox_id === inbox.id);
    assert.equal(kept.length, 50);
    assert.equal(count(200), 50);
    assert.equal(count(429) + count(503), 30);
    assert.deepEqual(kept.map((r) => Number(r.place_no)).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i + 1));
    assert.equal(new Set(rows('BinBodyParts').filter((r) => r.inbox_id === inbox.id).map((r) => r.request_id)).size, 50);
    await app.api('DELETE', `inboxes/${inbox.id}/requests`);
    assert.equal((await app.send(inbox)).status, 200);
  }
});

test('one free place and 20 requests at the same moment', { timeout: 20000 }, async () => {
  const inbox = await app.newInbox();
  for (let i = 0; i < 49; i++) await app.send(inbox);
  const waiting = [];
  app.fake.before = async (request) => {
    if (!isInsert('BinRequests')(request) || waiting.length >= 20) return false;
    await new Promise((resolve) => {
      waiting.push(resolve);
      if (waiting.length === 20) waiting.forEach((go) => go());
    });
    return false;
  };
  const answers = await Promise.all(Array.from({ length: 20 }, () => app.send(inbox).then((r) => r.status)));
  assert.equal(waiting.length, 20);
  assert.deepEqual(answers.sort(), [200, ...Array(19).fill(429)]);
  assert.equal(rows('BinRequests').length, 50);
});

test('expired requests are not shown and do not fill the inbox', async () => {
  const inbox = await app.newInbox();
  for (let i = 0; i < 50; i++) await app.send(inbox, '', { body: 'old' });
  assert.equal((await app.send(inbox)).status, 429);
  const [{ id }] = await app.list(inbox);
  for (const table of ['BinRequests', 'BinBodyParts']) for (const row of rows(table)) row.expires_at = Date.now() - 1;
  assert.equal((await app.list(inbox)).length, 0);
  assert.equal((await app.api('GET', `inboxes/${inbox.id}/requests/${id}`)).status, 404);
  assert.equal((await app.send(inbox, '/new')).status, 200);
  assert.deepEqual(rows('BinRequests').map((r) => r.req_path), ['/new']);
  assert.equal(rows('BinBodyParts').length, 0);
});

test('KEEP_HOURS sets the expiry, and nonsense stops the inbox', async () => {
  const inbox = await app.newInbox();
  process.env.KEEP_HOURS = '2';
  await app.send(inbox);
  const [request] = await app.list(inbox);
  assert.equal(new Date(request.expires_at) - new Date(request.received_at), 2 * 3_600_000);
  for (const bad of ['0', '169', 'x', '1.5']) {
    process.env.KEEP_HOURS = bad;
    assert.equal((await app.send(inbox)).status, 503);
  }
});

test('a lost reply to our own insert does not store the request twice', async () => {
  const inbox = await app.newInbox();
  for (const table of ['BinRequests', 'BinBodyParts']) {
    let drops = 1;
    app.fake.dropReply = (request) => isInsert(table)(request) && drops-- > 0;
    assert.equal((await app.send(inbox, '', { body: 'x'.repeat(7000) })).status, 200);
    assert.ok(drops <= 0);
  }
  assert.equal(rows('BinRequests').length, 2);
  assert.equal(rows('BinBodyParts').length, 4);
});

test('one inbox does not show or delete the requests of another', async () => {
  const [one, two] = [await app.newInbox(), await app.newInbox()];
  await app.send(one, '/one', { body: 'one' });
  await app.send(two, '/two', { body: 'two' });
  const [{ id }] = await app.list(one);
  assert.equal((await app.api('GET', `inboxes/${two.id}/requests/${id}`)).status, 404);
  assert.equal((await app.api('DELETE', `inboxes/${one.id}`)).status, 200);
  assert.equal((await app.send(one)).status, 404);
  assert.deepEqual(rows('BinRequests').map((r) => r.req_path), ['/two']);
  assert.equal(rows('BinBodyParts').length, 1);
});

test('bad ids, unknown routes, bad bodies and too many inboxes', async () => {
  for (const path of ['inboxes/abc', "inboxes/1' OR '1'='1", 'nothing', `inboxes/${'a'.repeat(32)}`, `inboxes/${'a'.repeat(32)}/other`]) {
    assert.equal((await app.api('GET', path)).status, 404, path);
  }
  assert.equal((await fetch(`${app.base}/in/x' OR '1'='1`)).status, 404);
  const raw = (body) => fetch(`${app.base}/api/inboxes`, { method: 'POST', headers: { 'x-owner-key': KEY }, body });
  assert.equal((await raw('{')).status, 400);
  assert.equal((await raw(`"${'x'.repeat(17_000)}"`)).status, 413);
  for (let i = 0; i < 20; i++) assert.equal((await app.api('POST', 'inboxes', { name: `n${i}` })).status, 201);
  assert.equal((await app.api('POST', 'inboxes', { name: 'more' })).status, 409);
});

test('no answer can run as HTML, except the page with its strict policy', async () => {
  const inbox = await app.newInbox({ reply_type: 'text/plain', reply_body: '<script>alert(1)</script>' });
  const answer = await app.send(inbox, '/<script>');
  assert.match(answer.headers.get('content-type'), /^text\/plain/);
  assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
  assert.match(answer.headers.get('content-security-policy'), /sandbox/);

  const page = await fetch(`${app.base}/`);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /require-trusted-types-for 'script'/);
  assert.doesNotMatch(csp, /unsafe|\*|data:/);
  const html = await page.text();
  assert.equal(html.match(/<\/script>/g).length, 1);
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  const hash = require('node:crypto').createHash('sha256').update(script).digest('base64');
  assert.ok(csp.includes(`script-src 'sha256-${hash}'`));
  assert.doesNotMatch(script, /\.(innerHTML|outerHTML|insertAdjacentHTML|write|srcdoc)\b|eval\(|new Function/);
  assert.doesNotMatch(html, /Test|receive_path":/);
});

test('the SDK is called with admin scope', async () => {
  await app.send(await app.newInbox());
  assert.ok(app.fake.requests.length > 3);
  for (const request of app.fake.requests) assert.equal(request.headers['x-catalyst-user'], 'admin');
});

test('a sender that hangs up in the middle leaves nothing behind', async () => {
  const inbox = await app.newInbox();
  await new Promise((resolve) => {
    const req = http.request(app.base + inbox.receive_path, { method: 'POST', headers: { 'content-length': 100 } });
    req.on('error', resolve).on('close', resolve);
    req.write('half');
    setTimeout(() => req.destroy(), 100);
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(rows('BinRequests').length, 0);
});
