'use strict';
// Turns one incoming request into a row, whatever it contains.
const crypto = require('node:crypto');
const net = require('node:net');
const { httpError } = require('./errors');
const { keepHeaders } = require('./headers');

const MAX_REQUESTS = 50; // per inbox
const MAX_BODY = 60_000; // bytes that are kept
const MAX_TARGET = 8000; // characters in path and query
const PART = 6000; // bytes per row. As Base64 that is 8,000 characters, and the column holds 10,000.
const TRIES = 12;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  let kept = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (kept < MAX_BODY) {
      const part = chunk.subarray(0, MAX_BODY - kept);
      chunks.push(part);
      kept += part.length;
    }
  }
  return { bytes: Buffer.concat(chunks), size };
}

// Only the last address in x-forwarded-for comes from Catalyst. The sender can write the others.
function senderIp(req) {
  const last = String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim();
  return net.isIP(last) ? last : '-';
}

// `target` is the part of the address after the receiving token, as Catalyst passes it on.
// Catalyst can change it on the way, see the README.
async function describeRequest(req, target, { now, keepMs, extra }) {
  if (target.length > MAX_TARGET) throw httpError(414, 'The address is too long for this inbox');
  const at = target.indexOf('?');
  const { bytes, size } = await readBody(req);
  // Node gives one character per byte here, so a raw byte becomes its own %XX.
  const ascii = (text) => text.replace(/[^\x21-\x7e]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return {
    requestId: crypto.randomBytes(16).toString('hex'),
    receivedAt: now,
    expiresAt: now + keepMs,
    method: req.method,
    path: ascii(at < 0 ? target : target.slice(0, at)),
    query: at < 0 ? null : ascii(target.slice(at + 1)),
    headers: keepHeaders(req.headers, extra),
    senderIp: senderIp(req),
    size,
    parts: Array.from({ length: Math.ceil(bytes.length / PART) }, (_, i) => bytes.subarray(i * PART, (i + 1) * PART).toString('base64')),
  };
}

// An inbox has 50 numbered places. The number is part of a unique column, so two requests can never
// take the same place, and there is no place 51.
async function storeRequest(store, inboxId, request) {
  for (let i = 0; i < TRIES; i++) {
    const places = await store.usedPlaces(inboxId);
    if (places.some(({ expiresAt }) => expiresAt <= request.receivedAt)) {
      // The job has not been here yet. Expired requests must not fill the inbox.
      await store.deleteRequests(inboxId, request.receivedAt);
      continue;
    }
    const used = new Set(places.map(({ place }) => place));
    const free = Array.from({ length: MAX_REQUESTS }, (_, n) => n + 1).filter((n) => !used.has(n));
    if (!free.length) throw httpError(429, 'This inbox is full. Its owner has to clear it first', { 'Retry-After': '60' });
    // A random free place, so that requests at the same moment rarely want the same one.
    if (await store.takePlace(inboxId, free[crypto.randomInt(free.length)], request)) {
      return store.saveBody(inboxId, request);
    }
  }
  throw httpError(503, 'Too many requests at the same moment', { 'Retry-After': '2' });
}

module.exports = { describeRequest, storeRequest, MAX_REQUESTS, MAX_BODY };
