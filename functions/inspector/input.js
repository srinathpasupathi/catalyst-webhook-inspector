'use strict';
const { httpError } = require('./errors');

const REPLY_TYPES = ['application/json', 'text/plain']; // no HTML: it would run on the address of your page
const FIELDS = ['name', 'reply_status', 'reply_type', 'reply_body'];
const DEFAULTS = { reply_status: 200, reply_type: 'application/json', reply_body: '{"ok":true}' };

function check(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Send a JSON object');
  const unknown = Object.keys(input).find((key) => !FIELDS.includes(key));
  if (unknown !== undefined) throw httpError(400, `Unknown field. Use ${FIELDS.join(', ')}`);
  const out = {};
  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.isWellFormed()) throw httpError(400, 'name must be text');
    out.name = input.name.trim();
    if (!out.name || out.name.length > 60) throw httpError(400, 'name must have 1 to 60 characters');
  }
  if (input.reply_status !== undefined) {
    const s = input.reply_status;
    if (!Number.isInteger(s) || !((s >= 200 && s <= 299) || (s >= 400 && s <= 599))) {
      throw httpError(400, 'reply_status must be a number from 200 to 299 or from 400 to 599');
    }
    out.reply_status = s;
  }
  if (input.reply_type !== undefined) {
    if (!REPLY_TYPES.includes(input.reply_type)) throw httpError(400, `reply_type must be ${REPLY_TYPES.join(' or ')}`);
    out.reply_type = input.reply_type;
  }
  if (input.reply_body !== undefined) {
    if (typeof input.reply_body !== 'string' || !input.reply_body.isWellFormed()) throw httpError(400, 'reply_body must be text');
    if (input.reply_body.length > 2000) throw httpError(400, 'reply_body can have 2,000 characters');
    out.reply_body = input.reply_body;
  }
  return out;
}

function newInbox(input) {
  const inbox = { ...DEFAULTS, ...check(input) };
  if (!inbox.name) throw httpError(400, 'name is missing');
  return inbox;
}

function changeInbox(input) {
  const change = check(input);
  if (!Object.keys(change).length) throw httpError(400, 'Nothing to change');
  return change;
}

module.exports = { newInbox, changeInbox };
