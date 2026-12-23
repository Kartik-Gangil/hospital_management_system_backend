const express = require("express");
const router = express.Router();
const prisma = require("../controller/DB");

const round2 = (v) => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;

function parseDateRange(date, from, to) {
    if (date) {
        const start = new Date(date);
        start.setHours(0, 0, 0, 0);
        const end = new Date(date);
        end.setHours(23, 59, 59, 999);
        return { gte: start, lte: end };
    }
    if (from && to) {
        const start = new Date(from);
        start.setHours(0, 0, 0, 0);
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        return { gte: start, lte: end };
    }
    if (from) {
        const start = new Date(from);
        start.setHours(0, 0, 0, 0);
        return { gte: start };
    }
    if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        return { lte: end };
    }
    return null;
}

/**
 * GET /medical/api/search/search?date=YYYY-MM-DD OR ?from=YYYY-MM-DD&to=YYYY-MM-DD
 */
router.get("/search", async (req, res) => {
    try {
        const { date, from, to, page = 1, limit = 50 } = req.query;
        const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
        const limitNumber = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
        const skip = (pageNumber - 1) * limitNumber;

        const filter = {};
        const range = parseDateRange(date, from, to);
        if (range) filter.createdAt = range;

        const [saleBills, totalCount, totalSales] = await Promise.all([
            prisma.saleBill.findMany({
                where: filter,
                include: {
                    items: {
                        include: {
                            stock: true,
                            product: true,
                        },
                    },
                },
                orderBy: { createdAt: "desc" },
                skip,
                take: limitNumber,
            }),
            prisma.saleBill.count({ where: filter }),
            prisma.saleBill.aggregate({
                where: filter,
                _sum: { TotalAmount: true, discount: true, amount: true },
            }),
        ]);

        res.status(200).json({
            success: true,
            pagination: {
                totalRecords: totalCount,
                currentPage: pageNumber,
                totalPages: Math.ceil(totalCount / limitNumber),
                pageSize: limitNumber,
            },
            totalSalesAmount: round2(totalSales._sum.TotalAmount || 0),
            totalDiscount: round2(totalSales._sum.discount || 0),
            totalGrossAmount: round2(totalSales._sum.amount || 0),
            data: saleBills,
        });
    } catch (error) {
        console.error("Sale Bill Search Error:", error);
        res.status(500).json({ success: false, message: "Error fetching sale bills" });
    }
});

/**
 * GET /medical/api/search/profit-report?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Returns summary KPIs, medicine-wise breakdown, and matching sale bills.
 */
router.get("/profit-report", async (req, res) => {
    try {
        const { from, to } = req.query;
        const filter = {};
        const range = parseDateRange(null, from, to);
        if (range) filter.createdAt = range;

        const bills = await prisma.saleBill.findMany({
            where: filter,
            include: {
                items: {
                    include: {
                        stock: { select: { id: true, batchNo: true, purchaseRate: true, expiryDate: true } },
                        product: { select: { id: true, name: true, packing: true, Prate: true } },
                    },
                },
            },
            orderBy: { createdAt: "desc" },
        });

        let totalUnitsSold = 0;
        let grossSales = 0;
        let totalDiscount = 0;
        let netRevenue = 0;
        let totalCost = 0;

        const productMap = new Map();

        const enrichedBills = bills.map((bill) => {
            const billGross = Number(bill.amount || 0);
            const billDiscount = Number(bill.discount || 0);
            const billNet = Number(bill.TotalAmount || 0);
            const discountRatio = billGross > 0 ? billDiscount / billGross : 0;

            let billCost = 0;
            let billUnits = 0;

            for (const item of bill.items) {
                const qty = Number(item.quantity || 0);
                const unitSellPrice = Number(item.mrp || 0);
                const itemGross = qty * unitSellPrice;
                const itemNet = itemGross * (1 - discountRatio);
                // Prefer actual batch purchaseRate; fall back to product master Prate
                const unitCost = Number(item.stock?.purchaseRate ?? item.product?.Prate ?? 0);
                const itemCost = qty * unitCost;

                billUnits += qty;
                billCost += itemCost;

                const pId = item.productId;
                const prev = productMap.get(pId) || {
                    productId: pId,
                    name: item.product?.name || "Unknown",
                    packing: item.product?.packing || "",
                    unitsSold: 0,
                    grossSales: 0,
                    netRevenue: 0,
                    cost: 0,
                    profit: 0,
                };
                prev.unitsSold += qty;
                prev.grossSales += itemGross;
                prev.netRevenue += itemNet;
                prev.cost += itemCost;
                prev.profit = prev.netRevenue - prev.cost;
                productMap.set(pId, prev);
            }

            totalUnitsSold += billUnits;
            grossSales += billGross;
            totalDiscount += billDiscount;
            netRevenue += billNet;
            totalCost += billCost;

            return {
                ...bill,
                unitsSold: billUnits,
                cost: round2(billCost),
                profit: round2(billNet - billCost),
            };
        });

        const products = Array.from(productMap.values())
            .map((p) => ({
                ...p,
                grossSales: round2(p.grossSales),
                netRevenue: round2(p.netRevenue),
                cost: round2(p.cost),
                profit: round2(p.profit),
            }))
            .sort((a, b) => b.profit - a.profit);

        res.status(200).json({
            success: true,
            summary: {
                totalBills: bills.length,
                totalUnitsSold,
                grossSales: round2(grossSales),
                totalDiscount: round2(totalDiscount),
                netRevenue: round2(netRevenue),
                totalCost: round2(totalCost),
                netProfit: round2(netRevenue - totalCost),
            },
            products,
            data: enrichedBills,
        });
    } catch (error) {
        console.error("Profit Report Error:", error);
        res.status(500).json({ success: false, message: "Error generating profit report" });
    }
});

/**
 * GET /medical/api/search/expiry?days=60
 * Categorizes active stock batches (quantity > 0) into expired and expiringSoon.
 */
router.get("/expiry", async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 60, 1), 365);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const cutoff = new Date(today);
        cutoff.setDate(cutoff.getDate() + days);
        cutoff.setHours(23, 59, 59, 999);

        const stocks = await prisma.stock.findMany({
            where: {
                quantity: { gt: 0 },
                expiryDate: { lte: cutoff },
            },
            include: {
                product: {
                    select: {
                        id: true,
                        name: true,
                        packing: true,
                        company: true,
                        supplier: { select: { name: true } },
                    },
                },
            },
            orderBy: { expiryDate: "asc" },
        });

        const expired = [];
        const expiringSoon = [];

        for (const s of stocks) {
            const exp = new Date(s.expiryDate);
            const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            const entry = {
                id: s.id,
                productId: s.productId,
                productName: s.product?.name || "Unknown",
                packing: s.product?.packing || "",
                company: s.product?.company || s.product?.supplier?.name || "",
                batchNo: s.batchNo,
                expiryDate: s.expiryDate,
                quantity: s.quantity,
                purchaseRate: s.purchaseRate,
                mrp: s.mrp,
                stockValue: round2(s.quantity * s.purchaseRate),
                daysRemaining: diffDays,
                status: exp < today ? "expired" : "expiring_soon",
            };
            if (exp < today) {
                expired.push(entry);
            } else {
                expiringSoon.push(entry);
            }
        }

        res.status(200).json({
            success: true,
            windowDays: days,
            summary: {
                expiredBatches: expired.length,
                expiredUnits: expired.reduce((acc, r) => acc + r.quantity, 0),
                expiredValue: round2(expired.reduce((acc, r) => acc + r.stockValue, 0)),
                expiringSoonBatches: expiringSoon.length,
                expiringSoonUnits: expiringSoon.reduce((acc, r) => acc + r.quantity, 0),
                expiringSoonValue: round2(expiringSoon.reduce((acc, r) => acc + r.stockValue, 0)),
            },
            expired,
            expiringSoon,
        });
    } catch (error) {
        console.error("Expiry Report Error:", error);
        res.status(500).json({ success: false, message: "Error fetching expiry report" });
    }
});

module.exports = router;
