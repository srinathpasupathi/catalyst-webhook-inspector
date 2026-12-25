# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

A private request bin on Catalyst: an Advanced I/O function `inspector` (receiving address, API, page) and a job function `expire_requests`.

## Layout

- `functions/inspector/index.js` routes and owner key
- `functions/inspector/capture.js` one request to one row, limits, numbered places
- `functions/inspector/headers.js` which headers are kept
- `functions/inspector/body.js` stored bytes to text, JSON or binary
- `functions/inspector/curl.js` `buildCurl`, one function without imports. The page uses its source text
- `functions/inspector/page.js` HTML, CSS and the Content-Security-Policy. `client.js` is the browser script
- `functions/inspector/store.js` the only file here that uses the Catalyst SDK
- `functions/expire_requests/expire.js` deletes expired rows
- `test/fake-catalyst.js` fake Data Store API that the real SDK talks to. It reads the tables from README.md

## Commands

- `npm run setup` then `npm test`. Use Node 24. The curl tests need sh, bash or zsh, and curl.
- `npm run dev` runs the page locally with the fake.
- `catalyst deploy --only functions:inspector,functions:expire_requests` deploys. Ask the user first.

## Catalyst rules this code relies on

- Use `@zcatalyst/auth` and `@zcatalyst/datastore`, not `zcatalyst-sdk-node`, which is [deprecated](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Those packages need Node 22 or later. On Node 20, npm silently installs 0.0.x when no version is given. Keep exact 1.x versions and check the lockfile after any install.
- `zcAuth.init` reads headers that Catalyst adds to each request, so run it per request. Always give the scope.
- Always pass the app to the service class, so calls run with the scope you chose: `new Datastore(app)`.
- ZCQL returns rows wrapped by table name, and numbers in them are strings. It has no bound parameters: every value must fit a pattern in `safe`.
- One DELETE can leave rows behind. Repeat it until a SELECT finds none.
- A conditional UPDATE is not a lock. Use an insert into a unique column.
- The SDK resends writes after a dropped connection. A `DUPLICATE_VALUE` can be about your own row, so compare `request_id`.
- `INVALID_ID` can also mean that a table is missing.
- Catalyst can change the path and the query before the function runs: order, repeated names, `//`, a slash at the end. Don't promise the original address.
- Catalyst answers most `Authorization` headers with a 401 before the function runs. `Basic` gets through.
- Catalyst answers HEAD and OPTIONS itself. Only the last entry of `x-forwarded-for` cannot be forged.

## Don't change

- `headers.js` allows by rule. Never turn it into a list of what to remove, and never store, show or log `req.headers`.
- `NEVER` wins over `EXTRA_HEADERS`.
- The receiving token gives no access to the API, and the API answers never go to the receiving address.
- `place_key` is unique, and a place is a number from 1 to 50.
- `client.js` uses `textContent` only. No `innerHTML`, no inline handlers, no other origin in the policy.
- Answers of an inbox are JSON or plain text, with `nosniff` and the sandbox policy. No HTML and no redirects.
- In `curl.js`: single quotes for every value, `--data-raw` and not `--data`, Base64 for everything that is not plain ASCII. Run the shell tests after any change.
- `describe` in `errors.js`. Logging a whole SDK error can log request headers with credentials.
- Never commit `catalyst-config.json`.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
