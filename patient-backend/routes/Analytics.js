const express = require('express');
const router = express.Router();
const prisma = require('../controller/DB');
const { requirePermission, resolveTenantId } = require('../middleware/verifyToken');

// Summary metrics for Super Admin (all hospitals or ?hospitalId=) and Hospital Admin (own hospital only)
router.get('/summary', requirePermission('analytics.view'), async (req, res) => {
    try {
        const tenantId = resolveTenantId(req);
        const patientWhere = tenantId ? { hospitalId: tenantId } : {};
        const apptWhere = tenantId ? { hospitalId: tenantId } : {};

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        const [totalPatients, totalAppointments, todayAppointments, allStatuses, feesAgg, byHospital] = await Promise.all([
            prisma.patient.count({ where: patientWhere }),
            prisma.appointment.count({ where: apptWhere }),
            prisma.appointment.count({
                where: { ...apptWhere, Appointment_date: { gte: todayStart, lte: todayEnd } },
            }),
            prisma.appointment.groupBy({
                by: ['status'],
                where: apptWhere,
                _count: { _all: true },
            }),
            prisma.appointment.aggregate({
                where: { ...apptWhere, paymentStatus: 'Paid' },
                _sum: { fee: true },
            }),
            tenantId
                ? Promise.resolve([])
                : prisma.appointment.groupBy({
                      by: ['hospitalId'],
                      _count: { _all: true },
                      _sum: { fee: true },
                  }),
        ]);

        const statusBreakdown = {};
        for (const s of allStatuses) {
            statusBreakdown[s.status] = s._count._all;
        }

        return res.status(200).json({
            scope: tenantId || 'all',
            totalPatients,
            totalAppointments,
            todayAppointments,
            totalFeesCollected: Number(feesAgg._sum.fee || 0),
            statusBreakdown,
            byHospital: byHospital.map((row) => ({
                hospitalId: row.hospitalId,
                appointments: row._count._all,
                feesCollected: Number(row._sum.fee || 0),
            })),
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

module.exports = router;
