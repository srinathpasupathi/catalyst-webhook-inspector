'use strict';

const httpError = (status, message, headers) => Object.assign(new Error(message), { status, headers });

// Log these fields only: an SDK error can carry request headers, with tokens in them.
const describe = (error) => [error?.statusCode, error?.code, error?.message].filter(Boolean).join(' ').slice(0, 300) || 'unknown error';

module.exports = { httpError, describe };
