'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startFakeCatalyst, catalystHeaders } = require('./fake-catalyst');
const { deleteExpired } = require('../functions/expire_requests/expire');

let fake;
const logs = [];
const real = { log: console.log, error: console.error };
before(async () => {
  fake = await startFakeCatalyst();
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
});
after(async () => {
  Object.assign(console, real);
  await fake.stop();
});

async function runJob(headers = catalystHeaders) {
  let outcome = null;
  const context = { catalystHeaders: headers, closeWithSuccess: () => { outcome = 'success'; }, closeWithFailure: () => { outcome = 'failure'; } };
  await require('../functions/expire_requests')({}, context);
  return outcome;
}

test('the job removes every expired row, also when there are many, and no other', async () => {
  const now = Date.now();
  for (const name of ['BinRequests', 'BinBodyParts']) {
    const { rows } = fake.tables[name];
    for (let i = 0; i < 700; i++) rows.push({ ROWID: `1${i}`, expires_at: now - 1000 });
    for (let i = 0; i < 3; i++) rows.push({ ROWID: `2${i}`, expires_at: now + 60_000 });
  }
  assert.equal(await runJob(), 'success', logs.join('\n'));
  for (const name of ['BinRequests', 'BinBodyParts']) assert.equal(fake.tables[name].rows.length, 3);
  assert.match(logs.at(-1), /DELETE calls: 6\. Nothing left/);
  for (const request of fake.requests) assert.equal(request.headers['x-catalyst-user'], 'admin');
});

test('the job stops in time and leaves the rest for the next run', async () => {
  let clock = 0;
  const query = async (sql) => { clock += 60_000; return sql.startsWith('SELECT') ? [{}] : []; };
  assert.equal((await deleteExpired(query, 1, () => clock)).finished, false);
  await assert.rejects(deleteExpired(query, '1 OR 1=1'), /Not a time/);
});

test('the job reports a failure, without headers in the log', async () => {
  fake.before = ({ reply }) => (reply(500, { error_code: 'INTERNAL', message: 'no' }), true);
  assert.equal(await runJob(), 'failure');
  assert.equal(await runJob({ 'x-zc-admin-cred-token': 'secret-token' }), 'failure');
  assert.doesNotMatch(logs.join('\n'), /secret-token|fake-admin-token/);
});

test('both functions pin 1.x of every @zcatalyst package', () => {
  for (const name of ['inspector', 'expire_requests']) {
    const folder = path.join(__dirname, '../functions', name);
    const lock = JSON.parse(fs.readFileSync(path.join(folder, 'package-lock.json')));
    const found = Object.entries(lock.packages).filter(([key]) => key.includes('node_modules/@zcatalyst/'));
    assert.ok(found.length >= 2);
    for (const [key, { version }] of found) assert.match(version, /^1\./, key);
    for (const version of Object.values(JSON.parse(fs.readFileSync(path.join(folder, 'package.json'))).dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  }
});

test('no variable has a name that Catalyst reserves', () => {
  const { env_variables: env } = JSON.parse(fs.readFileSync(path.join(__dirname, '../functions/inspector/catalyst-config.example.json'))).deployment;
  for (const name of Object.keys(env)) assert.doesNotMatch(name, /^(api_key|catalyst_.*|x_zoho_.*)$/i);
});
