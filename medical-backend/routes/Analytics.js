const express = require('express');
const router = express.Router();
const prisma = require('../controller/DB');
const { requirePermission, resolveTenantId } = require('../middleware/verifyToken');

// Pharmacy & revenue summary for Super Admin (all hospitals or ?hospitalId=) and Hospital Admin (own hospital only)
router.get('/summary', requirePermission('analytics.view'), async (req, res) => {
    try {
        const tenantId = resolveTenantId(req);
        const where = tenantId ? { hospitalId: tenantId } : {};

        const [totalProducts, totalSuppliers, totalPurchaseBills, totalSaleBills, salesAgg] = await Promise.all([
            prisma.product.count({ where }),
            prisma.supplier.count({ where }),
            prisma.purchaseBill.count({ where }),
            prisma.saleBill.count({ where }),
            prisma.saleBill.aggregate({
                where,
                _sum: { netAmount: true },
            }).catch(() => ({ _sum: { netAmount: 0 } })),
        ]);

        return res.status(200).json({
            scope: tenantId || 'all',
            totalProducts,
            totalSuppliers,
            totalPurchaseBills,
            totalSaleBills,
            totalSalesAmount: Number(salesAgg._sum?.netAmount || 0),
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

module.exports = router;
