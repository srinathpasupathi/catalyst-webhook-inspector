'use strict';
// Runs the generated commands in real shells, against a local server that writes down what arrives.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { buildCurl } = require('../functions/inspector/curl');
const { describeBody } = require('../functions/inspector/body');

const SHELLS = ['sh', 'bash', 'zsh'].filter((shell) => spawnSync(shell, ['-c', 'exit 0']).status === 0);
let server;
let base;
let folder;
let got;

before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'curl-test-'));
  fs.writeFileSync(path.join(folder, 'local-file'), 'LOCAL FILE CONTENT');
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    got.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/in/token`;
});
after(() => {
  server.close();
  server.closeAllConnections();
  // The one file that before() made. rmdir fails if a command has left anything else.
  fs.unlinkSync(path.join(folder, 'local-file'));
  fs.rmdirSync(folder);
});

const request = ({ method = 'POST', path: p = '', query = null, headers = [], body = '' }) => {
  const bytes = Buffer.from(body);
  return { method, path: p, query, headers, body: describeBody(bytes, bytes.length, bytes.length, '') };
};

async function run(shell, command, interactive = false) {
  got = [];
  // Interactive: the shell reads the command from stdin, as after a paste, with "!" history switched on.
  const args = interactive ? ['-i'] : ['-c', command];
  const child = spawn(shell, args, { cwd: folder, env: { PATH: process.env.PATH, HOME: folder, HISTFILE: '/dev/null', ZDOTDIR: '/var/empty', PS1: '', TERM: 'dumb' }, detached: interactive });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.stdin.on('error', () => {});
  child.stdin.end(interactive ? `echo first\n${shell === 'bash' ? 'set -H\n' : ''}${command}\nexit\n` : '');
  await new Promise((resolve) => child.on('close', resolve));
  assert.deepEqual(fs.readdirSync(folder), ['local-file'], `the command made a file: ${command}`);
  assert.equal(got.length, 1, `${shell} sent ${got.length} requests: ${out}`);
  return got[0];
}

const HOSTILE = [
  "'; touch hacked; echo '",
  "'\\''; touch hacked; '",
  '$(touch hacked) `touch hacked` ${HOME} $HOME "',
  "\\'; touch hacked #",
  '@local-file',
  '-o hacked',
  '| touch hacked & touch hacked > hacked < local-file',
  "a\n'; touch hacked\nb",
  'wow!! !1 !echo !$',
  'line one\ncheck !echo !!\n',
  'tab\there\r\n',
  'esc \u001b[201~\ntouch hacked\n',
  '\u202etxet \u2066hidden\u{e0041}',
  '\u{1f44b} ünï %s %n \\n \\0',
  '*? ~ [a] {b,c}',
  '\ufeffbom',
];

test('there is at least one shell to test with', () => assert.ok(SHELLS.length));

for (const shell of SHELLS) {
  test(`${shell}: hostile bodies arrive byte for byte and nothing else runs`, async () => {
    for (const body of [...HOSTILE, Buffer.from([0, 255, 39, 10, 13, 64, 200]), 'x'.repeat(60_000)]) {
      const arrived = await run(shell, buildCurl(request({ body }), base).command);
      assert.ok(arrived.body.equals(Buffer.from(body)), JSON.stringify(String(body).slice(0, 60)));
      assert.equal(arrived.method, 'POST');
    }
  });

  test(`${shell}: hostile paths, queries and headers`, async () => {
    for (const [target, query] of [["/a'b!!;touch%20hacked", "q='$(touch hacked)'".replace(/ /g, '%20')], ['/../../etc/./x', 'a[1]={b,c}&d=%00'], ['//x\\y`touch`', '#frag?&&'], ['/#frag', '&&=']]) {
      const arrived = await run(shell, buildCurl(request({ path: target, query }), base).command);
      const plain = (text) => decodeURIComponent(text.replaceAll('%00', '')).replaceAll('\\', '/');
      assert.equal(plain(arrived.url), plain(`/in/token${target}?${query}`));
      assert.equal(new URL(base).host, arrived.headers.host);
    }
    for (const value of HOSTILE.filter((v) => /^[\x20-\x7e]+$/.test(v))) {
      const arrived = await run(shell, buildCurl(request({ headers: [['x-webhook-test', value]] }), base).command);
      assert.equal(arrived.headers['x-webhook-test'], value.trim());
    }
  });

  test(`${shell}: a command that is pasted into a prompt does the same`, async (t) => {
    if (process.platform === 'win32') return t.skip();
    for (const body of HOSTILE) {
      const arrived = await run(shell, buildCurl(request({ body, headers: [['x-webhook-test', "it's !! $HOME"]] }), base).command, true);
      assert.ok(arrived.body.equals(Buffer.from(body)), JSON.stringify(body));
      assert.equal(arrived.headers['x-webhook-test'], "it's !! $HOME");
    }
  });
}

test('the headers are the ones that were stored, without additions by curl', async () => {
  const sent = await run('sh', buildCurl(request({ method: 'PATCH', headers: [['content-type', 'application/json'], ['x-hub-empty', '']], body: '{}' }), base).command);
  assert.equal(sent.method, 'PATCH');
  assert.deepEqual(Object.keys(sent.headers).sort(), ['content-length', 'content-type', 'host', 'x-hub-empty']);
  const bare = await run('sh', buildCurl(request({ method: 'GET' }), base).command);
  assert.deepEqual(Object.keys(bare.headers), ['host']);
});

test('headers with unusual characters are left out and named', () => {
  const { command, leftOut } = buildCurl(request({ headers: [['x-webhook-a', 'caf\u00e9'], ['x-webhook-b', 'a\tb'], ["x'; touch hacked", '1'], ['x-webhook-c', 'ok']] }), base);
  assert.deepEqual(leftOut, ['x-webhook-a', 'x-webhook-b', "x'; touch hacked"]);
  assert.doesNotMatch(command, /touch|caf/);
  assert.match(command, /x-webhook-c: ok/);
});

test('a command has nothing but printable ASCII and line breaks in it', () => {
  for (const body of HOSTILE) {
    assert.match(buildCurl(request({ body }), base).command, /^[\n\x20-\x7e]+$/);
  }
});

test('the function works from its source text, as in the page', () => {
  const copy = new Function(`${buildCurl}; return buildCurl;`)();
  const example = request({ body: "it's", path: '/x' });
  assert.deepEqual(copy(example, base), buildCurl(example, base));
});
