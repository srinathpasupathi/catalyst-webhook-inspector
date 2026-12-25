# Test results

What happened when this app ran on a live Catalyst project. All data was made up.

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development |
| Data centre | India |
| Functions | Node.js 24, `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0 |

These are observations from one day on a project that other tests used too. They are not guarantees. `$URL` is the function URL, `$ADDRESS` an inbox address, `$KEY` the owner key.

## Headers

A test function in the same project compared header names. It returned names and counts, never values.

| Test | Result |
|---|---|
| Headers that arrived without being sent | 18 |
| Kept by the rules | 0 |
| Kept when every name was listed in `EXTRA_HEADERS` | 0 |
| Sender uses made-up names that look like Catalyst's own | Dropped, also when listed |
| Names in the stored rows | Only names that a rule allows |
| Log entries that were read | No header names or values |

## Addresses

```bash
curl -g --path-as-is -X POST "$ADDRESS$TARGET" -d x
```

| Sent | Stored |
|---|---|
| `/a%20b/c` | `/a%20b/c` |
| `/%C3%BC?x=%F0%9F%98%80` | the same |
| `//double//x` | `/double/x` |
| `/a/` | `/a` |
| `/x?z=1&y=2&x=3` | `/x?x=3&y=2&z=1` |
| `/x?a=1&a=2&a=3` | `/x?a=3` |
| `/x?t=a%20b` | `/x?t=a+b` |
| `/x?flag` | `/x?flag=` |
| `/x?p=100%` | `/x`, without a query |
| `/a/../b`, `/a%2Fb`, `/x?a[]=1` | nothing, Catalyst answered 400 |
| `/a;b` | nothing, 403 |
| A path of 7,000 characters | stored |
| A path of 7,990 characters | nothing, 400 |

No query parameter was added. Empty path, query and answer body were stored and read back as empty.

## The limit of 50

| Test | Result |
|---|---|
| 6 rounds of 4 x 80 requests at once | Each round: 50 accepted, 270 got the 429 of this app, 50 stored |
| 429 from Catalyst itself in those rounds | 0 |
| 5 runs of 80 overlapping calls inside one function | Each run: 50 stored, 30 refused, never more than 50 seen |

Catalyst did answer 429 once in a later test.

## Bodies

| Sent | Stored |
|---|---|
| 60,000 random bytes | All, byte for byte, in 10 rows from one insert |
| 60,001 random bytes, 200,000 and 5,000,000 bytes | The first 60,000 bytes and the full size, marked as cut |
| Five binary bytes with a zero byte | The same bytes |
| JSON with an emoji | The same bytes, shown as JSON |
| `{"a":` as JSON | Shown as text, with a note that it is not valid JSON |
| No body | Shown as empty |
| Chunked, 46 and 60,001 bytes | The same as without chunks |
| Gzip | The same bytes, shown as binary |
| GET with a body | Arrived without the body |

## Methods and answers

GET, POST, PUT, PATCH and DELETE arrived. Catalyst itself answered HEAD with 405, OPTIONS with 400, and a browser's preflight request with 200.

The answers 200, 201, 204, 205, 400, 401, 404, 429, 500, 502, 503 and 599 reached the sender with the body and the type that were set. 204 and 205 had no body.

## Expiry

The first row is the real job, submitted once by hand through a job pool. The others ran the code of `expire.js` inside a test function.

| Test | Result |
|---|---|
| Job with 350 expired requests and 350 body parts | Success in 824 ms, all deleted, 1 current request untouched |
| 350 expired requests with 350 body parts | All deleted, 50 current requests untouched |
| 650 expired, three runs at once, 3 times | All deleted, no errors, 50 untouched |
| 650 expired, three calls at once | The same |

The job wrote one line to its log:

```text
Expired requests removed. DELETE calls: 4. Nothing left.
```

The hourly cron was not tested.

## Access

```bash
curl "$URL/api/inboxes"                                                   # 401
curl "$URL/api/inboxes" -H "x-owner-key: $RECEIVE_TOKEN"                  # 401
curl "$URL/api/inboxes/$INBOX_A/requests/$REQUEST_OF_B" -H "x-owner-key: $KEY"  # 404
curl "$ADDRESS/requests/$REQUEST_ID"                                      # the fixed answer, and one more request
```

A wrong key, the hash of the key and the key in the query also got a 401. An unknown address got a 404. Clearing one inbox left the other as it was.

## The page

- With and without the final slash, the page and its Content-Security-Policy arrived unchanged.
- HTML in the inbox name, path, query, headers, body and answer stayed text. The browser refused `innerHTML` on the live page.
- No sideways scrolling at 375 px. Light and dark were both looked at.
- All 18 stored requests were sent again with the curl command in sh, bash and zsh. Method, path, query, headers and body arrived the same each time, and nothing else ran. One of them had been cut, so only its first 60,000 bytes were sent.
- The copy buttons could not be tested there, because the browser refused clipboard access. The page then says so.

## Changed because of these tests

- A compressed JSON body was called invalid JSON. Nothing is said about it now.
- The message after a click was at the top of the page and could be out of sight. It stays visible now.
- The check for copies of a credential also handles a header with more than one value.
- The README and the page say that the path and the query can change.
