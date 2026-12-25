'use strict';
// Which request headers are kept? Catalyst adds headers of its own to every request, and some of
// them are credentials of your project. A list of what to remove would break as soon as Catalyst
// adds another one. So this works the other way round: a header is dropped unless a rule allows it.

const ALLOWED = new Set([
  'accept', 'accept-charset', 'accept-encoding', 'accept-language', 'cache-control', 'content-digest', 'content-encoding',
  'content-language', 'content-type', 'date', 'digest', 'idempotency-key', 'origin', 'referer', 'request-id', 'signature',
  'signature-input', 'traceparent', 'tracestate', 'user-agent', 'x-correlation-id', 'x-request-id',
  // Names that webhook senders use without a prefix of their own.
  'x-attempt-number', 'x-event-key', 'x-event-type', 'x-hook-uuid', 'x-request-uuid', 'x-signature', 'x-signature-256',
  'x-signature-ed25519', 'x-signature-timestamp', 'x-timestamp', 'x-topic', 'typeform-signature',
]);
const ALLOWED_PREFIX =
  /^(ce|linear|paddle|paypal|stripe|svix|webhook|x-amz-sns|x-atlassian|x-gitea|x-github|x-gitlab|x-hub|x-pagerduty|x-razorpay|x-shopify|x-slack|x-twilio|x-wc|x-webhook|x-zm)-[a-z0-9-]+$/;

// These win over every rule above and over EXTRA_HEADERS.
const NEVER = [
  /^(proxy-)?authorization$/,
  /cookie/,
  /zoho|catalyst|csrf/,
  /^(x-)?zc/,
  /(^|-)(token|secret|password|passwd|pwd|api-?key|apikey|auth|credentials?|cred|session|jwt|bearer)(-|$)/,
];
// They describe the connection between Catalyst and the function, not the one the sender made.
const CONNECTION = /^(host|connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|expect|via|forwarded|x-forwarded-.*|x-real-ip)$/;

const MAX_JSON = 9000; // the column holds 10,000 characters

const never = (name) => CONNECTION.test(name) || NEVER.some((rule) => rule.test(name));

// EXTRA_HEADERS: exact names of your own, with commas between them.
function readExtra(text) {
  return new Set((text || '').split(',').map((name) => name.trim().toLowerCase()).filter((name) => /^[a-z0-9-]{1,60}$/.test(name)));
}

// Returns [[name, value], ...]
function keepHeaders(headers, extra = new Set()) {
  // A second net: whatever its name is, a header that repeats one of the values from the
  // platform's own headers is dropped too.
  const secrets = Object.entries(headers)
    .filter(([name]) => /^x-zc-.*(cred|token|key|cookie|secret)/.test(name))
    // A header that arrived twice is one value with commas in it.
    .flatMap(([, value]) => [String(value), ...String(value).split(',').map((part) => part.trim())])
    .filter((value) => value.length >= 8);
  const kept = [];
  let size = 2;
  for (const [name, raw] of Object.entries(headers)) {
    const value = String(raw);
    if (never(name) || !(ALLOWED.has(name) || ALLOWED_PREFIX.test(name) || extra.has(name))) continue;
    if (secrets.some((secret) => value.includes(secret))) continue;
    size += asciiJson([name, value]).length + 1;
    if (size > MAX_JSON) break;
    kept.push([name, value]);
  }
  return kept;
}

// JSON with nothing but printable ASCII in it.
const asciiJson = (value) =>
  JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

module.exports = { keepHeaders, readExtra, asciiJson };
