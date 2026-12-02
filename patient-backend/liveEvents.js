const { redisClient } = require('./redisClient');

// Tell every connected dashboard that a list changed, so it can reload without a manual refresh.
// The message goes through Redis so it reaches the socket.io server in index.js (and any other instance).
async function publishChange(resource, payload = {}) {
    try {
        await redisClient.publish('data_changes', JSON.stringify({ resource, ...payload, at: Date.now() }));
    } catch (error) {
        console.error('publishChange failed', error);
    }
}

module.exports = { publishChange };
