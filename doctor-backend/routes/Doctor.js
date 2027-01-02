const express = require('express');
const { config } = require('dotenv');
const prisma = require('../controller/DB');
const router = express.Router();
const multer = require('multer');
const storage = require('../multerConfig');
const upload = multer({ storage });
const verifyToken = require('../middleware/verifyToken');
const { requirePermission, resolveTenantId } = verifyToken;
const {
    PERMISSION_CATALOG,
    DEFAULT_ROLE_PERMISSIONS,
    resolveEffectivePermissions,
    sanitizePermissions,
} = require('../middleware/permissions');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

config();

const safe = (d) => {
    if (!d) return d;
    const { Password, ...rest } = d;
    return {
        ...rest,
        effectivePermissions: resolveEffectivePermissions(d.Designation, d.permissions),
    };
};
const isHash = (p) => typeof p === 'string' && /^\$2[aby]\$/.test(p);

// Permission matrix metadata (catalog + default presets per role)
router.get('/permissions/catalog', verifyToken, (req, res) => {
    return res.status(200).json({
        catalog: PERMISSION_CATALOG,
        roleDefaults: DEFAULT_ROLE_PERMISSIONS,
    });
});

// Update a user's granular permission matrix
// IMPORTANT: Hospital Admin controls permissions for users in THEIR hospital.
// Super Admin is explicitly blocked from interfering with hospital-level user permissions.
router.put('/:id/permissions', verifyToken, async (req, res) => {
    try {
        if (req.user.designation === 'SUPER_ADMIN') {
            return res.status(403).json({
                error: 'Forbidden: Super Admin cannot modify hospital-level user permissions',
            });
        }
        const canManage =
            req.user.designation === 'Admin' ||
            req.user.designation === 'Developer' ||
            (Array.isArray(req.user.permissions) && req.user.permissions.includes('permissions.manage'));
        if (!canManage) {
            return res.status(403).json({ error: 'Forbidden: Only hospital admins can manage permissions' });
        }

        const { id } = req.params;
        const target = await prisma.doctor.findUnique({ where: { id } });
        if (!target) {
            return res.status(404).json({ error: 'User not found' });
        }
        if (target.Designation === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Cannot modify Super Admin permissions' });
        }
        if (target.hospitalId !== req.user.hospitalId) {
            return res.status(403).json({ error: 'Forbidden: User belongs to a different hospital' });
        }

        const cleanPerms = sanitizePermissions(req.body.permissions);
        const updated = await prisma.doctor.update({
            where: { id },
            data: { permissions: cleanPerms },
        });
        return res.status(200).json({
            message: 'Permissions updated successfully',
            data: safe(updated),
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Recruit staff within the caller's hospital (Hospital Admin)
router.post('/addDoctor', verifyToken, requirePermission('staff.manage'), upload.array('files', 5), async (req, res) => {
    try {
        if (req.user.designation === 'SUPER_ADMIN') {
            return res.status(403).json({
                error: 'Use POST /api/v1/hospitals/:id/admin to assign a Hospital Admin. Hospital Admins recruit staff.',
            });
        }

        const { email, Password, FullName, Department, Designation, Gender, Phone, Address, State, City, branch, permissions } = req.body;
        if (Designation === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Cannot create SUPER_ADMIN accounts' });
        }

        const missing = ['email', 'Password', 'FullName', 'Designation', 'Gender'].filter((k) => !String(req.body[k] ?? '').trim());
        if (missing.length) {
            return res.status(400).json({ message: `Missing required fields: ${missing.join(', ')}` });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const existing = await prisma.doctor.findUnique({ where: { email: normalizedEmail } });
        if (existing) {
            return res.status(400).json({ message: 'User already exists with this email' });
        }

        const initialPermissions = Array.isArray(permissions) && permissions.length > 0
            ? sanitizePermissions(permissions)
            : (DEFAULT_ROLE_PERMISSIONS[Designation] || []);

        const data = await prisma.doctor.create({
            data: {
                email: normalizedEmail,
                Password: await bcrypt.hash(Password, 10),
                FullName,
                Department: Department || undefined,
                Designation,
                Gender,
                Phone,
                Address,
                State,
                City,
                branch,
                hospitalId: req.user.hospitalId || null,
                permissions: initialPermissions,
                isActive: true,
            },
        });

        return res.status(200).json({ message: 'Staff added successfully', data: safe(data) });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Get all doctors (tenant-scoped; Super Admin can pass ?hospitalId=)
router.get('/get/allDoctors', verifyToken, async (req, res) => {
    try {
        const tenantId = resolveTenantId(req);
        const where = {
            Designation: { in: ['Doctor', 'CONSULTANT'] },
            ...(tenantId ? { hospitalId: tenantId } : {}),
        };
        const data = await prisma.doctor.findMany({
            where,
            orderBy: { created_at: 'asc' },
        });
        return res.status(200).json(data.map(safe));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// Get all users (tenant-scoped; Super Admin can pass ?hospitalId=)
router.get('/get/allUsers', verifyToken, requirePermission('staff.view'), async (req, res) => {
    try {
        const tenantId = resolveTenantId(req);
        const where = {
            ...(tenantId ? { hospitalId: tenantId } : {}),
            ...(req.user.designation !== 'SUPER_ADMIN' ? { Designation: { not: 'SUPER_ADMIN' } } : {}),
        };
        const data = await prisma.doctor.findMany({
            where,
            orderBy: { created_at: 'asc' },
        });
        return res.status(200).json(data.map(safe));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// Get specific doctor/user (tenant-scoped)
router.get('/:id', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const data = await prisma.doctor.findUnique({ where: { id } });
        if (!data) return res.status(404).json({ error: 'User not found' });
        if (req.user.designation !== 'SUPER_ADMIN' && data.hospitalId !== req.user.hospitalId) {
            return res.status(403).json({ error: 'Forbidden: Cross-hospital access denied' });
        }
        return res.status(200).json(safe(data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// Update doctor/user profile (tenant-scoped; self-edit allowed without role escalation)
router.put('/:id', verifyToken, upload.array('files', 5), async (req, res) => {
    try {
        const { email, Password, FullName, Department, Designation, Gender, Phone, Address, State, City, Document, isActive } = req.body;
        const { id } = req.params;
        const target = await prisma.doctor.findUnique({ where: { id } });
        if (!target) return res.status(404).json({ error: 'User not found' });

        if (req.user.designation === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Hospital Admins manage staff inside their hospital' });
        }
        if (target.hospitalId !== req.user.hospitalId) {
            return res.status(403).json({ error: 'Forbidden: Cross-hospital access denied' });
        }

        const isAdmin = ['Admin', 'Developer'].includes(req.user.designation) ||
            (Array.isArray(req.user.permissions) && req.user.permissions.includes('staff.manage'));
        if (!isAdmin && req.user.id !== id) {
            return res.status(403).json({ error: 'Forbidden: You can only update your own profile' });
        }
        if (Designation === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Cannot promote to SUPER_ADMIN' });
        }

        const data = await prisma.doctor.update({
            where: { id },
            data: {
                email,
                Password: Password ? await bcrypt.hash(Password, 10) : undefined,
                FullName,
                Department,
                Designation: isAdmin ? Designation : undefined,
                isActive: isAdmin && typeof isActive === 'boolean' ? isActive : undefined,
                Gender,
                Phone,
                Address,
                State,
                City,
                Document,
            },
        });
        return res.status(200).json(safe(data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// Remove staff (Hospital Admin inside their own hospital only)
router.delete('/:id', verifyToken, requirePermission('staff.manage'), async (req, res) => {
    try {
        if (req.user.designation === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Forbidden: Hospital Admins manage staff inside their hospital' });
        }
        const { id } = req.params;
        const target = await prisma.doctor.findUnique({ where: { id } });
        if (!target) return res.status(404).json({ error: 'User not found' });
        if (target.hospitalId !== req.user.hospitalId) {
            return res.status(403).json({ error: 'Forbidden: Cross-hospital access denied' });
        }
        if (target.id === req.user.id) {
            return res.status(400).json({ error: 'Cannot delete your own active account' });
        }
        const data = await prisma.doctor.delete({ where: { id } });
        return res.status(200).json(safe(data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// Login route
router.post('/login', async (req, res) => {
    try {
        const email = String(req.body?.email ?? '').trim().toLowerCase();
        const password = req.body?.password;
        const data = await prisma.doctor.findUnique({
            where: { email },
            include: { hospital: { select: { id: true, name: true, code: true, isActive: true } } },
        });
        if (!data) {
            return res.status(401).json({ message: 'Invalid email or password' });
        }
        if (!data.isActive) {
            return res.status(403).json({ message: 'Account is deactivated. Contact your hospital admin.' });
        }
        if (data.Designation !== 'SUPER_ADMIN' && data.hospital && !data.hospital.isActive) {
            return res.status(403).json({ message: 'This hospital account is currently suspended. Contact the Super Admin.' });
        }

        const allowLegacy = process.env.ALLOW_LEGACY_PLAINTEXT_LOGIN === 'true';
        const hashed = isHash(data.Password);
        const ok = hashed
            ? await bcrypt.compare(String(password ?? ''), data.Password)
            : (allowLegacy && data.Password === password);
        if (!ok) {
            return res.status(401).json({ message: 'Invalid email or password' });
        }
        if (!hashed && allowLegacy) {
            await prisma.doctor.update({ where: { id: data.id }, data: { Password: await bcrypt.hash(password, 10) } });
        }

        const effectivePermissions = resolveEffectivePermissions(data.Designation, data.permissions);
        jwt.sign(
            {
                id: data.id,
                designation: data.Designation,
                hospitalId: data.hospitalId || null,
                permissions: effectivePermissions,
            },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '12h' },
            (err, token) => {
                if (err) return res.status(500).json({ error: err.message });
                return res.status(200).json({
                    token,
                    id: data.id,
                    designation: data.Designation,
                    hospitalId: data.hospitalId || null,
                    hospitalName: data.hospital?.name || (data.Designation === 'SUPER_ADMIN' ? 'All Hospitals (Super Admin)' : null),
                    permissions: effectivePermissions,
                });
            }
        );
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

module.exports = router;
