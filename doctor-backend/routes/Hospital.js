const express = require('express');
const bcrypt = require('bcrypt');
const prisma = require('../controller/DB');
const verifyToken = require('../middleware/verifyToken');
const { requireRole } = verifyToken;
const { DEFAULT_ROLE_PERMISSIONS } = require('../middleware/permissions');

const router = express.Router();

const safeDoctor = (d) => {
    if (!d) return d;
    const { Password, ...rest } = d;
    return rest;
};

// List hospitals: Super Admin sees all; Hospital Admin sees only their own hospital
router.get('/', verifyToken, async (req, res) => {
    try {
        if (req.user.designation === 'SUPER_ADMIN') {
            const hospitals = await prisma.hospital.findMany({
                orderBy: { created_at: 'desc' },
                include: {
                    _count: { select: { doctors: true } },
                },
            });
            return res.status(200).json({ hospitals });
        }
        if (!req.user.hospitalId) {
            return res.status(200).json({ hospitals: [] });
        }
        const hospital = await prisma.hospital.findUnique({
            where: { id: req.user.hospitalId },
            include: { _count: { select: { doctors: true } } },
        });
        return res.status(200).json({ hospitals: hospital ? [hospital] : [] });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Super Admin: create a new hospital tenant
router.post('/', verifyToken, requireRole('SUPER_ADMIN'), async (req, res) => {
    try {
        const { name, code, address, city, state, phone, email } = req.body;
        if (!String(name ?? '').trim() || !String(code ?? '').trim()) {
            return res.status(400).json({ message: 'Hospital name and code are required' });
        }
        const normalizedCode = String(code).trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
        const existing = await prisma.hospital.findUnique({ where: { code: normalizedCode } });
        if (existing) {
            return res.status(400).json({ message: 'Hospital code already exists' });
        }
        const hospital = await prisma.hospital.create({
            data: {
                name: String(name).trim(),
                code: normalizedCode,
                address: address || null,
                city: city || null,
                state: state || null,
                phone: phone || null,
                email: email || null,
            },
        });
        return res.status(201).json({ message: 'Hospital created successfully', hospital });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Super Admin: activate/deactivate or update hospital metadata
router.patch('/:id', verifyToken, requireRole('SUPER_ADMIN'), async (req, res) => {
    try {
        const { id } = req.params;
        const { name, address, city, state, phone, email, isActive } = req.body;
        const data = {};
        if (name !== undefined) data.name = String(name).trim();
        if (address !== undefined) data.address = address;
        if (city !== undefined) data.city = city;
        if (state !== undefined) data.state = state;
        if (phone !== undefined) data.phone = phone;
        if (email !== undefined) data.email = email;
        if (typeof isActive === 'boolean') data.isActive = isActive;

        const hospital = await prisma.hospital.update({ where: { id }, data });
        return res.status(200).json({ message: 'Hospital updated', hospital });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Super Admin: allot / create the initial Hospital Admin for a hospital
// Note: Does NOT override permissions for existing staff (hospital admins own permission matrix).
router.post('/:id/admin', verifyToken, requireRole('SUPER_ADMIN'), async (req, res) => {
    try {
        const { id } = req.params;
        const { email, Password, FullName, Gender, Phone, branch } = req.body;
        const hospital = await prisma.hospital.findUnique({ where: { id } });
        if (!hospital) {
            return res.status(404).json({ message: 'Hospital not found' });
        }
        const missing = ['email', 'Password', 'FullName', 'Gender'].filter((k) => !String(req.body[k] ?? '').trim());
        if (missing.length) {
            return res.status(400).json({ message: `Missing required fields: ${missing.join(', ')}` });
        }
        const existing = await prisma.doctor.findUnique({ where: { email: String(email).trim().toLowerCase() } });
        if (existing) {
            return res.status(400).json({ message: 'A user with this email already exists' });
        }
        const admin = await prisma.doctor.create({
            data: {
                email: String(email).trim().toLowerCase(),
                Password: await bcrypt.hash(String(Password), 10),
                FullName: String(FullName).trim(),
                Designation: 'Admin',
                Gender,
                Phone: Phone || null,
                branch: branch || hospital.city || null,
                hospitalId: hospital.id,
                isActive: true,
                permissions: DEFAULT_ROLE_PERMISSIONS.Admin,
            },
        });
        return res.status(201).json({
            message: 'Hospital Admin assigned successfully',
            admin: safeDoctor(admin),
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Super Admin: cross-hospital overview & staff metrics (read-only)
router.get('/overview/metrics', verifyToken, requireRole('SUPER_ADMIN'), async (req, res) => {
    try {
        const hospitals = await prisma.hospital.findMany({
            orderBy: { created_at: 'desc' },
            include: {
                doctors: {
                    select: { id: true, Designation: true, isActive: true },
                },
            },
        });
        const totalHospitals = hospitals.length;
        const activeHospitals = hospitals.filter((h) => h.isActive).length;
        let totalStaff = 0;
        let activeStaff = 0;
        const perHospital = hospitals.map((h) => {
            const byRole = {};
            let hActive = 0;
            for (const d of h.doctors) {
                totalStaff += 1;
                if (d.isActive) {
                    activeStaff += 1;
                    hActive += 1;
                }
                byRole[d.Designation] = (byRole[d.Designation] || 0) + 1;
            }
            return {
                id: h.id,
                name: h.name,
                code: h.code,
                city: h.city,
                state: h.state,
                isActive: h.isActive,
                created_at: h.created_at,
                staffCount: h.doctors.length,
                activeStaffCount: hActive,
                staffByRole: byRole,
            };
        });
        return res.status(200).json({
            summary: { totalHospitals, activeHospitals, inactiveHospitals: totalHospitals - activeHospitals, totalStaff, activeStaff },
            hospitals: perHospital,
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

module.exports = router;
