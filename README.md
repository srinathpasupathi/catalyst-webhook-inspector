# Webhook inspector and request bin on Catalyst by Zoho

A private request bin on [Catalyst by Zoho](https://catalyst.zoho.com/) for looking at webhooks: create an inbox, send any request to its address, and see what arrived.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

What it does:

- Shows method, path, query, headers and body of each request on a small page.
- Copies a request as a curl command, so that you can send it again to your own machine.
- Answers with the status and the body that you choose.
- Keeps the address that receives apart from the key that reads.
- Keeps up to 50 requests per inbox and deletes them after 24 hours.

## Status

**Run live on 25 December 2026** in the Development environment, India data centre, on Node 24. The details are in [RESULTS.md](RESULTS.md).

- No header that Catalyst adds was kept, also when every name was listed in `EXTRA_HEADERS`.
- 1,920 requests, sent 80 at a time in 6 rounds, never left more than 50 in the inbox.
- Bodies up to 60,000 bytes came back byte for byte, and larger ones were cut and marked.
- The job `expire_requests`, submitted once through a job pool, deleted 350 expired requests and their body parts and left the current one. The same code deleted 650, also when it ran three times at once.
- 18 stored requests were sent again with their curl commands in sh, bash and zsh, and arrived the same.
- The page showed hostile values as text, at desktop width and at 375 px, light and dark. It was opened through a local address that passed everything on to the live function.

**Tested locally only**, with 43 automated tests: a job that fails or runs out of time, a lost reply to an insert, and Data Store errors. The tests run the real `@zcatalyst` packages against a small fake Data Store (`test/fake-catalyst.js`).

**Not tested:** the hourly cron, the copy buttons on the live HTTPS address (the browser used for the test refuses clipboard access), signing in on the live address in a browser, and events from a real webhook provider.

## How it fits together

```text
any sender ----- /in/TOKEN/... --> function inspector --> BinRequests, BinBodyParts
you, with key --- page, /api/... --> function inspector --> BinInboxes

Cron, every hour --> job function expire_requests --> deletes expired rows
```

| File | What it does |
|---|---|
| `functions/inspector/index.js` | Routes, owner key, answers |
| `functions/inspector/headers.js` | Which headers are kept |
| `functions/inspector/capture.js` | Reads a request, limits, the 50 places of an inbox |
| `functions/inspector/curl.js` | The curl command, used by the page and by the tests |
| `functions/inspector/page.js`, `client.js` | The page |
| `functions/inspector/store.js` | All Data Store calls of this function |
| `functions/expire_requests/` | The job |

## Quickest way

Clone the repo, open it in a coding agent, and paste the prompt from [PROMPT.md](PROMPT.md).

## Look at it on your own machine first

```bash
npm run setup
npm run dev
```

This serves the page on `http://127.0.0.1:3000/`. Open it and enter the owner key `local`. It uses the fake Data Store, and nothing reaches Catalyst.

## Doing it yourself

You need Node.js 22 or later, a Catalyst project, and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. Install the packages and run the tests.

   ```bash
   npm run setup
   npm test
   ```

2. Link the folder to your project. Check afterwards that the content of `catalyst.json` is unchanged. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   ```

3. In the console, open **CloudScale > Data Store** and create three tables. Names are case-sensitive.

   `BinInboxes`

   | Column | Type | Settings |
   | --- | --- | --- |
   | `inbox_id` | Var Char, 32 | **Is Unique**, Is Mandatory |
   | `receive_token` | Var Char, 48 | **Is Unique**, Is Mandatory |
   | `inbox_name` | Var Char, 60 | Is Mandatory |
   | `reply_status` | Int | Is Mandatory |
   | `reply_type` | Var Char, 50 | Is Mandatory |
   | `reply_body` | Text | |
   | `created_at` | BigInt | Is Mandatory |

   `BinRequests`

   | Column | Type | Settings |
   | --- | --- | --- |
   | `place_key` | Var Char, 50 | **Is Unique**, Is Mandatory |
   | `place_no` | Int | Is Mandatory |
   | `inbox_id` | Var Char, 32 | Is Mandatory |
   | `request_id` | Var Char, 32 | **Is Unique**, Is Mandatory |
   | `received_at` | BigInt | Is Mandatory |
   | `expires_at` | BigInt | Is Mandatory |
   | `req_method` | Var Char, 20 | Is Mandatory |
   | `req_path` | Text | |
   | `req_query` | Text | |
   | `req_headers` | Text | Is Mandatory |
   | `sender_ip` | Var Char, 50 | Is Mandatory |
   | `body_size` | Int | Is Mandatory |

   `BinBodyParts`

   | Column | Type | Settings |
   | --- | --- | --- |
   | `part_key` | Var Char, 50 | **Is Unique**, Is Mandatory |
   | `request_id` | Var Char, 32 | Is Mandatory |
   | `inbox_id` | Var Char, 32 | Is Mandatory |
   | `part_no` | Int | Is Mandatory |
   | `expires_at` | BigInt | Is Mandatory |
   | `part_text` | Text | Is Mandatory |

   Leave all three empty. `req_path`, `req_query` and `reply_body` are not mandatory, because they can be empty. Times are in milliseconds since 1970. [Is Unique cannot be changed after the column exists](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). Remove all permissions of the App User role on the three tables: both functions use admin scope and nobody else needs them.

4. Create the owner key. Put its **hash** into the config file, and the key into your password manager. Git ignores the two copies.

   ```bash
   npm run new-key
   cp functions/inspector/catalyst-config.example.json functions/inspector/catalyst-config.json
   cp functions/expire_requests/catalyst-config.example.json functions/expire_requests/catalyst-config.json
   ```

   | Variable | Meaning |
   |---|---|
   | `OWNER_KEY_HASH` | SHA-256 of the owner key |
   | `KEEP_HOURS` | How long a request is kept, 1 to 168 |
   | `EXTRA_HEADERS` | More header names to keep, with commas between them. Can be empty |

5. Deploy, and note the URL of `inspector`. If it stops with "socket hang up", run it again.

   ```bash
   catalyst deploy --only functions:inspector,functions:expire_requests
   ```

6. In the console, open Job Scheduling.

   - Create a [job pool](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/create-jobpool/) of type Function. Its memory [must be higher](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/key-concepts/) than the memory of `expire_requests`.
   - Create a [pre-defined cron](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/submit-job-predefined-cron/) that runs every hour and submits a job for `expire_requests` to that pool.

7. Open the function URL in your browser, enter the owner key and create an inbox.

## Use it

Copy the address of the inbox and give it to the sender. You can add a path and a query:

```bash
curl -X POST "$ADDRESS/orders/paid?test=1" -H "content-type: application/json" -d '{"order":1042}'
```

On the page, select the request. Under **Send it again**, put the address of your own server into **Send to** and copy the command. The path and the query of the request are added to that address, as Catalyst passed them on.

The command is for sh, bash and zsh. Do not paste it into fish, PowerShell or the Windows command prompt: they read quotes in another way. A body that is not plain ASCII is written as Base64, and the command decodes it with `base64 -d`.

### Answers

New inboxes answer 200 with `{"ok":true}`. You can set a status from 200 to 299 or from 400 to 599, JSON or plain text, and up to 2,000 characters. That is enough to see how a sender handles a 500. HTML and redirects are not possible, because the address would then be useful for phishing.

### The API

Set `URL` to the function URL without a slash at the end, and `KEY` to the owner key.

```bash
curl -X POST "$URL/api/inboxes" -H "x-owner-key: $KEY" -d '{"name":"Payment events"}'
curl "$URL/api/inboxes" -H "x-owner-key: $KEY"

curl -X POST "$URL/api/inboxes/$INBOX_ID" -H "x-owner-key: $KEY" \
  -d '{"reply_status":503,"reply_type":"text/plain","reply_body":"try later"}'

curl "$URL/api/inboxes/$INBOX_ID/requests" -H "x-owner-key: $KEY"              # newest first
curl "$URL/api/inboxes/$INBOX_ID/requests/$REQUEST_ID" -H "x-owner-key: $KEY"  # with headers and body

curl -X DELETE "$URL/api/inboxes/$INBOX_ID/requests" -H "x-owner-key: $KEY"    # clear
curl -X DELETE "$URL/api/inboxes/$INBOX_ID" -H "x-owner-key: $KEY"             # the address stops working
```

### Limits

These are this repo's own choices, in `index.js`, `input.js`, `capture.js` and `headers.js`.

| What | Limit | What happens |
|---|---|---|
| Inboxes | 20 | 409 |
| Requests in an inbox | 50 | The sender gets a 429 until you clear it or requests expire |
| Body | 60,000 bytes are kept | The rest is dropped. The page shows the full size and says that the body is cut |
| Path and query | 8,000 characters | 414. Catalyst can refuse a shorter one with a 400 |
| Headers | 9,000 characters as JSON | The headers after that are dropped |

## Which headers you see

Catalyst adds headers of its own to each request, and some of them are credentials of your project. So a header is dropped **unless** a rule in `headers.js` allows it. This also covers headers that Catalyst may add later.

| | Headers |
|---|---|
| Kept | Common ones such as `content-type`, `user-agent`, `accept`, `traceparent`, `idempotency-key`, and event, delivery and signature headers of common webhook senders, such as `x-github-*`, `x-shopify-*`, `stripe-*`, `svix-*`, `webhook-*` |
| Kept if you list them | Other names, in `EXTRA_HEADERS` |
| Never kept | `authorization`, `cookie`, names with `token`, `secret`, `password`, `api-key` or similar, and names that look like Catalyst's own |

A header that repeats the value of a Catalyst credential is dropped too, whatever its name is.

**If a header is missing here, it may still have been sent.** The page cannot tell you which ones were dropped. Look at `headers.js` first.

Some headers describe the connection. Your function gets the connection from Catalyst, not from the sender, so these can be different, missing or added, and they are not kept: `host`, `connection`, `keep-alive`, `content-length`, `transfer-encoding`, `te`, `trailer`, `upgrade`, `expect`, `via`, `forwarded`, `x-forwarded-*`, `x-real-ip`. Any other header can be changed on the way as well. `accept-encoding` is a common one. Names are shown in lower case, and a header that was sent twice can appear as one value with a comma.

## Things that can catch you out

- **The path and the query can change on the way.** Measured on 25 December 2026 in the Development environment, before the function ran:
  - The parameters came in another order. Of a repeated name such as `a=1&a=2`, only the last one arrived.
  - `%20` in the query became `+`, and `flag` became `flag=`. A query with a wrong `%` was missing.
  - `//` became `/`, and a slash at the end was gone.
  - Addresses with `/../`, `%2F`, `;`, or unencoded `[`, `]`, `{` or `}` got a 400 or 403 and are not in the inbox.

  So a signature that covers the address may not match what you see here. No parameters were added.
- **Most `Authorization` headers never arrive.** Measured on the same day: `Basic` got through. `Bearer`, `Token`, `vapid` and others got a 401 from Catalyst before the function ran. A sender that uses them does not work with this.
- **A GET arrives without its body.** Measured on the same day.
- **The address is public.** Anyone who has it can fill the inbox with 50 requests. It gives no access to what is stored. If it leaks, delete the inbox and create another.
- **Webhooks can contain personal data.** Use test events. Everyone with the owner key can read every inbox.
- **Secrets in the path, the query or the body are stored.** Only headers are filtered.
- **HEAD and OPTIONS never arrive.** Measured on 25 December 2026 in the Development environment: Catalyst itself answers HEAD with 405 and OPTIONS with 400, or 200 for a browser's preflight request. A sender that checks the address in this way does not work with this.
- **Catalyst can answer 429** before the function runs when many requests come at once. Those are not in the inbox.
- **Signatures are shown, not checked.** A signature covers the exact bytes of the body. The curl command sends the same bytes unless the body was cut.
- **Some senders check the address first** and expect a value from their request back. The answer here is fixed, so set it by hand or use another tool.
- **Without the job, rows stay in the tables.** Expired requests are hidden at once and make room for new ones, but only the job deletes them from inboxes that get no requests.
- **The key stays in the tab.** The page keeps it in `sessionStorage` until the tab is closed. Other functions of the same project have the same origin, so do not host pages of strangers there.
- **Answers can carry a technical cookie.** This app sets none, but Catalyst adds one.
- **The sender's address** is the last entry of `x-forwarded-for`. The sender can write the entries before it.
- **Two requests at the same time.** `place_key` holds the inbox and a number from 1 to 50 and is unique, so two requests cannot take the same place. A conditional UPDATE is not a lock; use an insert into a unique column. Keep the unique columns: the limit depends on them.
- **The SDK needs Node 22 or later.** With Node 20, `npm install @zcatalyst/auth` installs the old 0.0.4 without an error. This repo pins the 1.x versions and uses the `node24` stack.
- **A deploy replaces the environment variables** of a function with the ones in its `catalyst-config.json`. Change them there, not only in the console.
- Create the cron in the console. [Pre-defined crons](https://docs.catalyst.zoho.com/en/job-scheduling/help/cron/key-concepts/) can be moved to Production when you deploy the project there. Crons created from code are not moved.

## When not to use this

- You need to receive webhooks for a real application. Requests are cut, dropped when the inbox is full, and deleted.
- You need to see every header, the path or the query exactly as they were sent.
- Several people need separate logins. There is one owner key.
- You want requests forwarded to your machine as they arrive. Here you copy them one by one.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-cron-heartbeat](https://github.com/srinathpasupathi/catalyst-cron-heartbeat): get an alert when a scheduled job did not run
- [catalyst-feed-digest](https://github.com/srinathpasupathi/catalyst-feed-digest): read RSS and Atom feeds and make one digest a day
- [catalyst-page-analytics](https://github.com/srinathpasupathi/catalyst-page-analytics): count page views on a small website without storing who came
- [catalyst-scheduled-reports](https://github.com/srinathpasupathi/catalyst-scheduled-reports): email a daily or weekly report from a table, once per period

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
