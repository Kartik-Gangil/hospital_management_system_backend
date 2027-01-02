const jwt = require('jsonwebtoken');

const extractToken = (req) => {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim();
    }
    if (req.query && typeof req.query.token === 'string' && req.query.token.trim()) {
        return req.query.token.replace(/^Bearer\s+/i, '').trim();
    }
    return '';
};

const verifyToken = (req, res, next) => {
    const token = extractToken(req);
    if (!token) {
        return res.status(401).json({ error: 'Unauthorized: Token missing' });
    }
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;
        return next();
    } catch (err) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
    }
};

const requireRole = (...allowedRoles) => (req, res, next) => {
    const role = req.user && req.user.designation;
    if (!role || !allowedRoles.includes(role)) {
        return res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
    }
    return next();
};

const requirePermission = (...requiredPermissions) => (req, res, next) => {
    const user = req.user || {};
    if (user.designation === 'Admin' || user.designation === 'Developer') {
        return next();
    }
    const perms = Array.isArray(user.permissions) ? user.permissions : [];
    const hasAll = requiredPermissions.every((p) => perms.includes(p));
    if (!hasAll) {
        return res.status(403).json({
            error: `Forbidden: Missing required permission (${requiredPermissions.join(', ')})`,
        });
    }
    return next();
};

// Super Admin can optionally scope reads/analytics by ?hospitalId= or x-hospital-id.
// Every other role is strictly locked to req.user.hospitalId.
const resolveTenantId = (req) => {
    if (req.user && req.user.designation === 'SUPER_ADMIN') {
        const candidate = req.query?.hospitalId || req.headers['x-hospital-id'] || req.body?.hospitalId || null;
        return candidate && String(candidate).trim() ? String(candidate).trim() : null;
    }
    return (req.user && req.user.hospitalId) ? String(req.user.hospitalId) : null;
};

module.exports = verifyToken;
module.exports.requireRole = requireRole;
module.exports.requirePermission = requirePermission;
module.exports.resolveTenantId = resolveTenantId;
module.exports.extractToken = extractToken;
