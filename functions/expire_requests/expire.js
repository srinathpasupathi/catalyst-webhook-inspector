'use strict';

const TABLES = ['BinRequests', 'BinBodyParts'];
const MAX_MS = 10 * 60_000; // a job has 15 minutes

// One DELETE can leave rows behind, so repeat it until a SELECT finds none.
async function deleteExpired(query, now, clock = Date.now) {
  if (!Number.isSafeInteger(now)) throw new Error('Not a time');
  const end = clock() + MAX_MS;
  let rounds = 0;
  for (const table of TABLES) {
    const rows = `FROM ${table} WHERE expires_at <= ${now}`;
    while ((await query(`SELECT ROWID ${rows} LIMIT 1`)).length) {
      if (clock() > end) return { rounds, finished: false };
      await query(`DELETE ${rows}`);
      rounds += 1;
    }
  }
  return { rounds, finished: true };
}

module.exports = { deleteExpired };
