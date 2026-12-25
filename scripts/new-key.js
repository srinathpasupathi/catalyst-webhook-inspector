'use strict';
const crypto = require('node:crypto');

const key = crypto.randomBytes(32).toString('hex');
console.log(`Owner key, to open the page. It is not shown again:\n  ${key}\n`);
console.log(`OWNER_KEY_HASH, for functions/inspector/catalyst-config.json:\n  ${crypto.createHash('sha256').update(key).digest('hex')}`);
