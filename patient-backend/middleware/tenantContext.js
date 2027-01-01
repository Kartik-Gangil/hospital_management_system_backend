const { AsyncLocalStorage } = require('node:async_hooks');
const { resolveTenantId } = require('./verifyToken');

const storage = new AsyncLocalStorage();

function getTenantContext() {
    return storage.getStore() || { hospitalId: null, isSuperAdmin: false };
}

function runWithTenant(context, fn) {
    return storage.run(context, fn);
}

// Express middleware mounted right after verifyToken.
// Captures the active tenant hospitalId for every downstream Prisma query (including $transaction).
function tenantMiddleware(req, res, next) {
    const isSuperAdmin = Boolean(req.user && req.user.designation === 'SUPER_ADMIN');
    const hospitalId = resolveTenantId(req);
    return storage.run({ hospitalId, isSuperAdmin }, () => next());
}

module.exports = {
    getTenantContext,
    runWithTenant,
    tenantMiddleware,
};
