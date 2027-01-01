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
        return res.status(403).json({ error: 'Invalid or expired token' });
    }
};

const requireRole = (...allowedRoles) => (req, res, next) => {
    const role = req.user && req.user.designation;
    if (!role || !allowedRoles.includes(role)) {
        return res.status(403).json({ error: 'Forbidden: Insufficient permissions' });
    }
    return next();
};

module.exports = verifyToken;
module.exports.requireRole = requireRole;
module.exports.extractToken = extractToken;
