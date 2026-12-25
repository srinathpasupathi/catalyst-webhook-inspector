'use strict';
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { deleteExpired } = require('./expire');

const CALL_TIMEOUT_MS = 30_000;

module.exports = async (jobRequest, context) => {
  try {
    // Admin scope: a scheduled job has no signed-in user.
    const app = await zcAuth.init(context, { scope: 'admin' });
    // Always pass the app to the service class, so calls run with the scope you chose.
    const datastore = new Datastore(app);
    const query = async (zcql) => {
      let timer;
      const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Data Store did not answer in time')), CALL_TIMEOUT_MS);
      });
      try {
        return (await Promise.race([datastore.executeZCQLQuery(zcql), timeout])) || [];
      } finally {
        clearTimeout(timer);
      }
    };
    const { rounds, finished } = await deleteExpired(query, Date.now());
    console.log(`Expired requests removed. DELETE calls: ${rounds}. ${finished ? 'Nothing left.' : 'The next run continues.'}`);
    context.closeWithSuccess();
  } catch (error) {
    // Chosen fields only: an SDK error can carry headers with tokens in them.
    console.error('Expiry failed:', [error?.statusCode, error?.code, error?.message].filter(Boolean).join(' ').slice(0, 300) || 'unknown error');
    context.closeWithFailure();
  }
};
