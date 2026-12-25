'use strict';
// The only file in this function that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { asciiJson } = require('./headers');

const INBOXES = 'BinInboxes';
const REQUESTS = 'BinRequests';
const PARTS = 'BinBodyParts';
const INBOX_COLUMNS = 'ROWID, inbox_id, receive_token, inbox_name, reply_status, reply_type, reply_body, created_at';
const CALL_TIMEOUT_MS = 8000;
const TRIES = 3;

// ZCQL has no bound parameters. So nothing goes into a query unless it fits one of these. All
// letters are lower case, because "=" in ZCQL ignores upper and lower case.
const SAFE = { id: /^[0-9a-f]{32}$/, token: /^[0-9a-f]{48}$/, int: /^\d{1,19}$/ };
function safe(kind, value) {
  if (!SAFE[kind].test(String(value))) throw new Error(`Unsafe ${kind} for ZCQL`);
  return String(value);
}

const isBusy = (error) => error?.statusCode === 429 || error?.code === 'TOO_MANY_REQUESTS';

// SDK calls have no timeout of their own. Catalyst can answer 429 to a call that it did not run.
async function call(run) {
  for (let attempt = 1; ; attempt++) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Data Store did not answer in time')), CALL_TIMEOUT_MS);
    });
    try {
      return await Promise.race([run(), timeout]);
    } catch (error) {
      if (!isBusy(error) || attempt === TRIES) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, (0.5 + Math.random()) * 200 * attempt));
  }
}

const toInbox = (row) => ({
  rowId: String(row.ROWID),
  id: row.inbox_id,
  token: row.receive_token,
  name: row.inbox_name,
  reply: { status: Number(row.reply_status), type: row.reply_type, body: row.reply_body ?? '' },
  createdAt: Number(row.created_at),
});

const inboxRow = (fields) => Object.fromEntries(Object.entries({
  inbox_name: fields.name, reply_status: fields.reply_status, reply_type: fields.reply_type, reply_body: fields.reply_body,
}).filter(([, value]) => value !== undefined));

const toSummary = (row) => ({
  id: row.request_id,
  receivedAt: Number(row.received_at),
  expiresAt: Number(row.expires_at),
  method: row.req_method,
  path: row.req_path ?? '',
  size: Number(row.body_size),
});

async function createStore(req) {
  // Admin scope: senders and the owner are not Catalyst users. index.js has checked the owner key
  // or the receiving token by the time a row is read or written.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  const query = async (zcql) => ((await call(() => datastore.executeZCQLQuery(zcql))) || []).map((row) => Object.values(row)[0]);

  // One DELETE can leave rows behind, so repeat it until a SELECT finds none.
  async function deleteAll(table, where) {
    for (let round = 0; round < 10; round++) {
      if (!(await query(`SELECT ROWID FROM ${table} WHERE ${where} LIMIT 1`)).length) return;
      await query(`DELETE FROM ${table} WHERE ${where}`);
    }
    throw new Error(`${table} still has rows to delete`);
  }

  return {
    async listInboxes() {
      return (await query(`SELECT ${INBOX_COLUMNS} FROM ${INBOXES} ORDER BY created_at DESC LIMIT 100`)).map(toInbox);
    },
    async inboxById(id) {
      const [row] = await query(`SELECT ${INBOX_COLUMNS} FROM ${INBOXES} WHERE inbox_id = '${safe('id', id)}' LIMIT 1`);
      return row ? toInbox(row) : null;
    },
    async inboxByToken(token) {
      const [row] = await query(`SELECT ${INBOX_COLUMNS} FROM ${INBOXES} WHERE receive_token = '${safe('token', token)}' LIMIT 1`);
      return row ? toInbox(row) : null;
    },
    async createInbox({ id, token, createdAt, ...fields }) {
      try {
        await call(() => datastore.table(INBOXES).insertRow({ inbox_id: id, receive_token: token, created_at: createdAt, ...inboxRow(fields) }));
      } catch (error) {
        // The id is random, so a duplicate is our own row: the SDK sends a write again when the connection breaks.
        if (error?.code !== 'DUPLICATE_VALUE') throw error;
      }
    },
    changeInbox: (rowId, fields) => call(() => datastore.table(INBOXES).updateRow({ ROWID: rowId, ...inboxRow(fields) })),
    deleteInbox: (rowId) => query(`DELETE FROM ${INBOXES} WHERE ROWID = ${safe('int', rowId)}`),

    async usedPlaces(inboxId) {
      const rows = await query(`SELECT place_no, expires_at FROM ${REQUESTS} WHERE inbox_id = '${safe('id', inboxId)}' LIMIT 300`);
      return rows.map((row) => ({ place: Number(row.place_no), expiresAt: Number(row.expires_at) }));
    },

    // place_key is unique, and only that decides. false: somebody else has this place.
    async takePlace(inboxId, place, request) {
      const placeKey = `${safe('id', inboxId)}.${safe('int', place)}`;
      try {
        await call(() => datastore.table(REQUESTS).insertRow({
          place_key: placeKey,
          place_no: place,
          inbox_id: inboxId,
          request_id: request.requestId,
          received_at: request.receivedAt,
          expires_at: request.expiresAt,
          req_method: request.method,
          req_path: request.path,
          req_query: request.query === null ? '' : `?${request.query}`,
          req_headers: asciiJson(request.headers),
          sender_ip: request.senderIp,
          body_size: request.size,
        }));
        return true;
      } catch (error) {
        if (error?.code !== 'DUPLICATE_VALUE') throw error;
        // The duplicate can be our own row, when the SDK has sent the insert twice.
        const [row] = await query(`SELECT request_id FROM ${REQUESTS} WHERE place_key = '${placeKey}' LIMIT 1`);
        return row?.request_id === request.requestId;
      }
    },

    async saveBody(inboxId, request) {
      if (!request.parts.length) return;
      try {
        await call(() => datastore.table(PARTS).insertRows(request.parts.map((part, i) => ({
          part_key: `${request.requestId}.${i}`,
          request_id: request.requestId,
          inbox_id: inboxId,
          part_no: i,
          expires_at: request.expiresAt,
          part_text: part,
        }))));
      } catch (error) {
        // The request id is random, so these are our own rows. A reader compares the size.
        if (error?.code !== 'DUPLICATE_VALUE') throw error;
      }
    },

    async listRequests(inboxId, now) {
      const rows = await query(
        `SELECT request_id, received_at, expires_at, req_method, req_path, body_size FROM ${REQUESTS} ` +
        `WHERE inbox_id = '${safe('id', inboxId)}' AND expires_at > ${safe('int', now)} ORDER BY received_at DESC LIMIT 300`);
      return rows.map(toSummary);
    },

    async getRequest(inboxId, requestId, now) {
      const [row] = await query(
        'SELECT request_id, received_at, expires_at, req_method, req_path, req_query, req_headers, sender_ip, body_size ' +
        `FROM ${REQUESTS} WHERE request_id = '${safe('id', requestId)}' AND inbox_id = '${safe('id', inboxId)}' AND expires_at > ${safe('int', now)} LIMIT 1`);
      if (!row) return null;
      const parts = await query(`SELECT part_no, part_text FROM ${PARTS} WHERE request_id = '${safe('id', requestId)}' ORDER BY part_no ASC LIMIT 50`);
      return {
        ...toSummary(row),
        query: row.req_query ? row.req_query.slice(1) : null,
        headers: JSON.parse(row.req_headers),
        senderIp: row.sender_ip === '-' ? null : row.sender_ip,
        bytes: Buffer.concat(parts.map((part) => Buffer.from(part.part_text, 'base64'))),
      };
    },

    // Everything in an inbox, or only what has expired by a time.
    async deleteRequests(inboxId, expiredBy) {
      const where = `inbox_id = '${safe('id', inboxId)}'${expiredBy === undefined ? '' : ` AND expires_at <= ${safe('int', expiredBy)}`}`;
      await deleteAll(REQUESTS, where);
      await deleteAll(PARTS, where);
    },
  };
}

module.exports = { createStore };
