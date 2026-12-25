'use strict';
/* global buildCurl */
// Runs in the browser. page.js puts it into the page, together with buildCurl from curl.js.
//
// Everything a sender wrote is hostile. It only ever becomes text: nodes are made with
// createElement and filled with textContent. The page's Content-Security-Policy also turns off
// innerHTML and every script that is not this one.
const base = location.pathname.replace(/\/+$/, '');
const app = document.getElementById('app');
const message = document.getElementById('message');
const KEY = 'inspector-owner-key';
const state = { inboxes: [], inbox: null, requests: [], room: 0, request: null, timer: null };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

// Shows characters that would be invisible, or would reorder the line, by their number.
const visible = (text) => text.replace(/[^\n\t\u200c\u200d\P{C}]/gu, (c) => `\u27e8U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}\u27e9`);
const time = (iso) => el('time', { dateTime: iso, title: iso }, new Date(iso).toLocaleString());
const bytes = (n) => (n === 1 ? '1 byte' : `${n.toLocaleString()} bytes`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function say(text, isError = false) {
  message.textContent = text;
  message.className = isError ? 'error' : '';
}

async function api(method, path, body) {
  const response = await fetch(`${base}/api/${path}`, {
    method,
    headers: { 'x-owner-key': sessionStorage.getItem(KEY) || '', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer;
  if (response.status === 401) sessionStorage.removeItem(KEY);
  throw Object.assign(new Error(answer.error || `The server answered ${response.status}`), { status: response.status });
}

// Wraps a click or a submit: one at a time, and errors end up on the page.
const run = (work) => async (event) => {
  event.preventDefault();
  const button = event.submitter || event.currentTarget;
  button.disabled = true;
  say('');
  try {
    await work(event);
  } catch (error) {
    say(error.message, true);
    if (error.status === 401) signIn();
  } finally {
    button.disabled = false;
  }
};

const field = (label, control, hint) => el('label', {}, el('span', {}, label), control, hint ? el('small', {}, hint) : null);

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    say(`${what} copied`);
  } catch {
    say('The browser did not allow copying. Select the text and copy it yourself.', true);
  }
}

function signIn() {
  clearInterval(state.timer);
  const key = el('input', { type: 'password', name: 'key', required: true, autocomplete: 'current-password' });
  app.replaceChildren(el('form', { className: 'narrow', onsubmit: run(async () => {
    sessionStorage.setItem(KEY, key.value.trim());
    await openInboxes();
  }) }, field('Owner key', key, 'It stays in this browser tab until you close it.'), el('button', {}, 'Open')));
  key.focus();
}

async function openInboxes() {
  clearInterval(state.timer);
  Object.assign(state, { inbox: null, request: null, inboxes: (await api('GET', 'inboxes')).inboxes });
  const name = el('input', { name: 'name', required: true, maxLength: 60, placeholder: 'Payment events' });
  app.replaceChildren(
    el('h2', {}, 'Inboxes'),
    state.inboxes.length
      ? el('ul', { className: 'rows' }, ...state.inboxes.map((inbox) => el('li', {},
        el('button', { className: 'row', onclick: run(() => openInbox(inbox.id)) },
          el('strong', {}, visible(inbox.name)), el('span', { className: 'soft' }, 'Created ', time(inbox.created_at))))))
      : el('p', { className: 'soft' }, 'No inboxes yet. Create one, and send a webhook to its address.'),
    el('form', { className: 'inline', onsubmit: run(async () => {
      const { inbox } = await api('POST', 'inboxes', { name: name.value });
      await openInbox(inbox.id);
    }) }, field('New inbox', name), el('button', {}, 'Create')),
  );
}

const addressOf = (inbox) => location.origin + base + inbox.receive_path;

async function openInbox(id) {
  clearInterval(state.timer);
  state.request = null;
  await load(id);
  const { inbox } = state;
  const address = addressOf(inbox);

  const status = el('input', { type: 'number', min: 200, max: 599, required: true, value: inbox.reply_status });
  const type = el('select', {}, ...['application/json', 'text/plain'].map((value) => el('option', { value, selected: value === inbox.reply_type }, value)));
  const body = el('textarea', { rows: 3, maxLength: 2000, spellcheck: false, value: inbox.reply_body });
  const auto = el('input', { type: 'checkbox', onchange: () => {
    clearInterval(state.timer);
    if (auto.checked) state.timer = setInterval(() => { if (!document.hidden) refresh().catch((error) => { clearInterval(state.timer); auto.checked = false; say(error.message, true); }); }, 5000);
  } });

  app.replaceChildren(
    el('p', {}, el('button', { className: 'link', onclick: run(openInboxes) }, 'All inboxes')),
    el('h2', {}, visible(inbox.name)),
    el('div', { className: 'address' }, el('code', {}, address), el('button', { onclick: () => copy(address, 'Address') }, 'Copy address')),
    el('p', { className: 'soft' }, 'Anyone with this address can send to the inbox. It does not let them read anything.'),
    el('details', {}, el('summary', {}, 'What the inbox answers'),
      el('form', { onsubmit: run(async () => {
        await api('POST', `inboxes/${id}`, { reply_status: Number(status.value), reply_type: type.value, reply_body: body.value });
        say('Answer saved');
      }) }, el('div', { className: 'pair' }, field('Status', status, '200 to 299, or 400 to 599'), field('Content type', type)),
      field('Body', body), el('button', {}, 'Save answer'))),
    el('div', { className: 'bar' }, el('h3', {}, 'Requests'),
      el('label', { className: 'check' }, auto, el('span', {}, 'Refresh every 5 seconds')),
      el('button', { onclick: run(refresh) }, 'Refresh')),
    el('div', { className: 'columns' }, el('div', { id: 'requests' }), el('div', { id: 'request' })),
    el('div', { className: 'bar end' },
      el('button', { className: 'danger', onclick: run(async () => {
        if (!confirm('Delete all requests in this inbox?')) return;
        await api('DELETE', `inboxes/${id}/requests`);
        state.request = null;
        await refresh();
        document.getElementById('request').replaceChildren();
      }) }, 'Clear requests'),
      el('button', { className: 'danger', onclick: run(async () => {
        if (!confirm('Delete this inbox, its address and its requests?')) return;
        await api('DELETE', `inboxes/${id}`);
        await openInboxes();
      }) }, 'Delete inbox')),
  );
  showRequests();
}

async function load(id) {
  const answer = await api('GET', `inboxes/${id}/requests`);
  Object.assign(state, { inbox: answer.inbox, requests: answer.requests, room: answer.room_for });
}
async function refresh() {
  await load(state.inbox.id);
  showRequests();
}

function showRequests() {
  const list = document.getElementById('requests');
  if (!list) return;
  const rows = state.requests.map((request) => el('li', {},
    el('button', { className: 'row', 'aria-current': String(state.request === request.id), onclick: run(() => openRequest(request.id)) },
      el('span', {}, el('strong', {}, request.method), ' ', el('span', { className: 'path' }, request.path || '/')),
      el('span', { className: 'soft' }, time(request.received_at), `, ${bytes(request.size)}`))));
  list.replaceChildren(
    state.room === 0
      ? el('p', { className: 'error' }, 'This inbox is full. New requests get a 429 until you clear it or old ones expire.')
      : el('p', { className: 'soft' }, state.requests.length ? `${plural(state.requests.length, 'request')}, room for ${state.room} more` : 'Nothing yet. Send something to the address above.'),
    el('ul', { className: 'rows' }, ...rows));
}

async function openRequest(requestId) {
  const { request } = await api('GET', `inboxes/${state.inbox.id}/requests/${requestId}`);
  state.request = requestId;
  showRequests();
  const box = document.getElementById('request');
  const heading = el('h3', { tabIndex: -1 }, `${request.method} request`);
  box.replaceChildren(
    heading,
    el('dl', {},
      el('dt', {}, 'Received'), el('dd', {}, time(request.received_at)),
      el('dt', {}, 'Expires'), el('dd', {}, time(request.expires_at)),
      el('dt', {}, 'From'), el('dd', {}, request.sender_ip || 'Unknown'),
      el('dt', {}, 'Path'), el('dd', {}, el('code', {}, request.path || '/'))),
    ...section('Query', request.query === null ? null : table(queryPairs(request.query))),
    el('p', { className: 'soft' }, 'Catalyst can change the path and the query on the way. For example, a repeated name arrives once.'),
    ...section('Headers', request.headers.length ? table(request.headers) : null),
    el('p', { className: 'soft' }, 'Only known webhook headers are kept. Credentials and everything that Catalyst adds are left out.'),
    ...bodySection(request.body),
    ...curlSection(request),
  );
  heading.focus();
}

const section = (title, content) => [el('h4', {}, title), content || el('p', { className: 'soft' }, 'None')];
const table = (pairs) => el('dl', { className: 'pairs' }, ...pairs.flatMap(([name, value]) => [el('dt', {}, visible(name)), el('dd', {}, visible(value))]));

function queryPairs(query) {
  const decode = (text) => { try { return decodeURIComponent(text.replaceAll('+', ' ')); } catch { return text; } };
  return query.split('&').filter(Boolean).map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? [decode(part), ''] : [decode(part.slice(0, at)), decode(part.slice(at + 1))];
  });
}

function bodySection(body) {
  const notes = [];
  if (body.cut) notes.push(`The sender sent ${bytes(body.size)}. Only the first ${bytes(body.kept)} are kept.`);
  if (body.missing) notes.push('A part of this body was not stored.');
  if (body.json_error) notes.push(body.json_error);
  if (body.kind === 'empty') return [el('h4', {}, 'Body'), el('p', { className: 'soft' }, notes[0] || 'Empty')];

  const label = { json: 'JSON,', text: 'Text,', binary: 'Not text. These are the first bytes in hexadecimal. All of it is' }[body.kind];
  const content = body.text === null ? hex(body.base64) : visible(body.text);
  const pre = el('pre', { tabIndex: 0, 'aria-label': 'Body' }, content);
  let formatted = false;
  const format = body.kind === 'json' ? el('button', { onclick: () => {
    formatted = !formatted;
    pre.textContent = formatted ? visible(JSON.stringify(JSON.parse(body.text), null, 2)) : content;
    format.textContent = formatted ? 'Show as sent' : 'Format';
  } }, 'Format') : null;
  return [el('div', { className: 'bar' }, el('h4', {}, 'Body'), format), el('p', { className: 'soft' }, `${label} ${bytes(body.size)}`),
    ...notes.map((note) => el('p', { className: 'error' }, note)), pre];
}

function hex(base64) {
  const data = Uint8Array.from(atob(base64.slice(0, 344)), (c) => c.charCodeAt(0)).slice(0, 256);
  const lines = [];
  for (let i = 0; i < data.length; i += 8) lines.push(Array.from(data.slice(i, i + 8), (b) => b.toString(16).padStart(2, '0')).join(' '));
  return lines.join('\n');
}

function curlSection(request) {
  const target = el('input', { type: 'url', value: addressOf(state.inbox), spellcheck: false, oninput: () => update() });
  const pre = el('pre', { tabIndex: 0, 'aria-label': 'curl command' });
  const note = el('p', { className: 'soft' });
  const button = el('button', { onclick: () => copy(pre.textContent, 'Command') }, 'Copy as curl');
  function update() {
    let address = null;
    try { address = new URL(target.value); } catch { /* not finished yet */ }
    button.disabled = !address || !/^https?:$/.test(address.protocol);
    if (button.disabled) {
      pre.textContent = 'Enter an address that starts with http:// or https://';
      return;
    }
    const { command, leftOut } = buildCurl(request, address.origin + address.pathname);
    pre.textContent = command;
    note.textContent = [
      'For sh, bash and zsh.',
      leftOut.length ? `Left out, because of unusual characters: ${leftOut.join(', ')}.` : '',
      request.body.cut ? 'The body is not complete.' : '',
    ].filter(Boolean).join(' ');
  }
  update();
  return [el('h4', {}, 'Send it again'), field('Send to', target, 'Change this to replay the request against your own machine.'), pre, note, button];
}

if (sessionStorage.getItem(KEY)) openInboxes().catch((error) => { signIn(); say(error.message, true); });
else signIn();
