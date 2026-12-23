const express = require('express');
const router = express.Router();
const prisma = require('../controller/DB')

const toNum = (v, fallback = 0) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
};
const round2 = (v) => Math.round((toNum(v) + Number.EPSILON) * 100) / 100;
const resolveDiscount = (baseAmount, discount, discountType = 'flat', discountValue = null) => {
    const rawVal = discountValue !== null && discountValue !== undefined && discountValue !== '' ? toNum(discountValue) : toNum(discount);
    const safeVal = Math.max(0, rawVal);
    const computed = discountType === 'percent' ? (baseAmount * Math.min(safeVal, 100)) / 100 : safeVal;
    return round2(Math.min(Math.max(computed, 0), baseAmount));
};
const startOfToday = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
};

router.post('/createCompany', async (req, res) => {
    try {
        const { name, address, phone, email, gstNo, DLno } = req.body;
        const missing = ['name', 'address', 'phone', 'email', 'gstNo', 'DLno'].filter(k => !String(req.body[k] ?? '').trim());
        if (missing.length) return res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
        if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "Invalid email" });
        // Logic to create a company using the provided details
        await prisma.supplier.create({
            data: {
                name,
                address,
                phone,
                email,
                gstNo,
                DLno
            }
        });
        return res.status(201).json({ message: "Company created successfully" });
    } catch (error) {
        console.error("Error creating company:", error);
        return res.status(500).json({ error: "Failed to create company" });
    }
})



router.post('/addMedicine', async (req, res) => {
    try {
        const { name, supplierId, packing, mrp, Prate, ConvCASE, sgst, cgst, company, Tabs } = req.body;
        if (!String(name ?? '').trim() || !supplierId) return res.status(400).json({ error: "Product name and supplier are required" });
        const supplier = await prisma.supplier.findUnique({ where: { id: supplierId } });
        if (!supplier) return res.status(400).json({ error: "Supplier not found" });
        const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
        await prisma.product.create({
            data: {
                name,
                packing,
                mrp: num(mrp),
                Prate: num(Prate),
                ConvCASE: num(ConvCASE),
                sgst: num(sgst),
                cgst: num(cgst),
                company,
                supplierId,
                Tabs
            }
        })
        return res.status(201).json({ message: "Product created successfully" });

    } catch (error) {
        console.error("Error creating Product:", error);
        return res.status(500).json({ error: "Failed to create Product" });
    }
})

router.post('/PurchaseBill', async (req, res) => {
    const {
        invoiceNo,
        invoiceDate,
        supplierId,
        discount = 0,
        discountType = 'flat',
        discountValue = null,
        items
    } = req.body;
    if (!invoiceNo || !supplierId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Invoice number, supplier and at least one item are required" });
    }

    try {
        const result = await prisma.$transaction(async (tx) => {
            let totalTaxable = 0;
            let totalGST = 0;
            let totalAmount = 0;

            const billItemsData = items.map((item) => {
                const qty = Math.max(0, parseInt(item.quantity, 10) || 0);
                const freeQty = Math.max(0, parseInt(item.freeQty, 10) || 0);
                const purchaseRate = round2(item.purchaseRate);
                const mrp = round2(item.mrp);
                const gstPercent = Math.max(0, parseInt(item.gstPercent, 10) || 0);
                const pack = item.pack !== undefined && item.pack !== '' && item.pack !== null ? parseInt(item.pack, 10) : null;

                if (!item.productId || !String(item.batchNo || '').trim() || !item.expiryDate || qty <= 0) {
                    throw new Error("Each item must include product, batch number, expiry date, and quantity > 0");
                }

                const taxable = round2(qty * purchaseRate);
                const gstAmount = round2((taxable * gstPercent) / 100);
                const total = round2(taxable + gstAmount);

                totalTaxable += taxable;
                totalGST += gstAmount;
                totalAmount += total;

                return {
                    productId: item.productId,
                    batchNo: String(item.batchNo).trim(),
                    expiryDate: new Date(item.expiryDate),
                    quantity: qty,
                    freeQty,
                    purchaseRate,
                    mrp,
                    pack: Number.isFinite(pack) ? pack : null,
                    taxableAmount: taxable,
                    gstPercent,
                    gstAmount,
                    totalAmount: total
                };
            });

            totalTaxable = round2(totalTaxable);
            totalGST = round2(totalGST);
            totalAmount = round2(totalAmount);
            const cgstPayable = round2(totalGST / 2);
            const sgstPayable = round2(totalGST / 2);

            const discountAmount = resolveDiscount(totalAmount, discount, discountType, discountValue);
            const afterDiscount = round2(Math.max(0, totalAmount - discountAmount));
            const netAmount = Math.round(afterDiscount);
            const roundOff = round2(netAmount - afterDiscount);

            const bill = await tx.purchaseBill.create({
                data: {
                    invoiceNo,
                    invoiceDate: new Date(invoiceDate),
                    supplierId,
                    taxableAmount: totalTaxable,
                    totalGST,
                    cgstPayable,
                    sgstPayable,
                    discount: discountAmount,
                    roundOff,
                    netAmount,
                    totalAmount,
                    items: {
                        create: billItemsData
                    }
                },
                include: {
                    items: true
                }
            });

            for (const item of bill.items) {
                const totalQty = item.quantity + item.freeQty;
                const existingStock = await tx.stock.findUnique({
                    where: {
                        productId_batchNo: {
                            productId: item.productId,
                            batchNo: item.batchNo
                        }
                    }
                });

                if (existingStock) {
                    await tx.stock.update({
                        where: { id: existingStock.id },
                        data: {
                            quantity: existingStock.quantity + totalQty,
                            purchaseRate: toNum(item.purchaseRate),
                            mrp: toNum(item.mrp),
                            expiryDate: item.expiryDate
                        }
                    });
                } else {
                    await tx.stock.create({
                        data: {
                            productId: item.productId,
                            batchNo: item.batchNo,
                            expiryDate: item.expiryDate,
                            quantity: totalQty,
                            purchaseRate: toNum(item.purchaseRate),
                            mrp: toNum(item.mrp)
                        }
                    });
                }
            }

            return bill;
        });

        res.status(201).json({
            success: true,
            message: "Purchase bill created & stock updated",
            data: result
        });
    } catch (error) {
        console.error("Error creating Purchase Bill:", error);
        res.status(400).json({ error: error.message || "Failed to create Purchase Bill" });
    }
});

router.post('/addTemplate', async (req, res) => {
    try {
        const { name, description } = req.body;
        await prisma.template.create({
            data: {
                name,
                description
            }
        })
        return res.status(201).json({ message: "Template created successfully" });
    } catch (error) {
        console.error("Error creating template:", error);
        return res.status(500).json({ error: "Failed to create template" });
    }
})

// get routes

router.get('/getSuppliers', async (req, res) => {
    try {
        const suppliers = await prisma.supplier.findMany({
            // select: {
            //     id: true,
            //     name: true
            // }
        });
        return res.status(200).json(suppliers);
    } catch (error) {
        console.error("Error fetching suppliers:", error);
        return res.status(500).json({ error: "Failed to fetch suppliers" });
    }
})

router.get('/getProduct', async (req, res) => {
    try {
        const Product = await prisma.product.findMany({
            // select: {
            //     id: true,
            //     name: true,
            //     mrp:true
            // }
            include: {
                stocks: true
            }
        });
        return res.status(200).json(Product);
    } catch (error) {
        console.error("Error fetching products:", error);
        return res.status(500).json({ error: "Failed to fetch products" });
    }
})

router.get('/getTemplates', async (req, res) => {
    try {
        const template = await prisma.template.findMany({
            select: {
                id: true,
                name: true
            }
        });
        return res.status(200).json(template);
    } catch (error) {
        console.error("Error fetching template:", error);
        return res.status(500).json({ error: "Failed to fetch template" });
    }
})

router.get('/getTemplatesData/:id', async (req, res) => {
    try {
        const template = await prisma.template.findUnique({
            where: {
                id: req.params.id
            }
        });
        return res.status(200).json(template);
    } catch (error) {
        console.error("Error fetching template:", error);
        return res.status(500).json({ error: "Failed to fetch template" });
    }
})

// salebill API

router.post('/saleBill', async (req, res) => {
    const {
        name,
        phone = '',
        discount = 0,
        discountType = 'flat',
        discountValue = null,
        items
    } = req.body;
    if (!String(name ?? '').trim() || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Customer name and at least one item are required" });
    }

    try {
        const result = await prisma.$transaction(async (tx) => {
            const normalizedItems = items.map((item) => {
                const qty = Math.max(0, parseInt(item.quantity, 10) || 0);
                const mrp = round2(item.mrp);
                if (!item.productId || qty <= 0 || mrp < 0) {
                    throw new Error("Each item must have a valid product, quantity > 0, and non-negative MRP");
                }
                return {
                    productId: item.productId,
                    quantity: qty,
                    mrp,
                    itemAmount: round2(qty * mrp)
                };
            });

            const computedSubtotal = round2(normalizedItems.reduce((sum, item) => sum + item.itemAmount, 0));
            const discountAmount = resolveDiscount(computedSubtotal, discount, discountType, discountValue);
            const computedTotal = round2(Math.max(0, computedSubtotal - discountAmount));

            const today = startOfToday();

            // Pre-validate non-expired stock for every item before creating the bill
            const itemStocks = [];
            for (const item of normalizedItems) {
                const stocks = await tx.stock.findMany({
                    where: {
                        productId: item.productId,
                        quantity: { gt: 0 },
                        expiryDate: { gte: today }
                    },
                    orderBy: {
                        expiryDate: 'asc'
                    }
                });

                const totalAvailable = stocks.reduce((sum, s) => sum + s.quantity, 0);
                if (totalAvailable < item.quantity) {
                    const prod = await tx.product.findUnique({ where: { id: item.productId }, select: { name: true } });
                    const expiredAgg = await tx.stock.aggregate({
                        where: { productId: item.productId, quantity: { gt: 0 }, expiryDate: { lt: today } },
                        _sum: { quantity: true }
                    });
                    const expiredQty = expiredAgg._sum.quantity || 0;
                    const label = prod?.name || item.productId;
                    const extra = expiredQty > 0 ? ` (${expiredQty} expired units excluded)` : '';
                    throw new Error(`Insufficient non-expired stock for ${label}. Available: ${totalAvailable}${extra}`);
                }
                itemStocks.push({ item, stocks });
            }

            const saleBill = await tx.saleBill.create({
                data: {
                    Customer_Name: String(name).trim(),
                    amount: computedSubtotal,
                    phone: String(phone || '').trim(),
                    TotalAmount: computedTotal,
                    discount: discountAmount
                }
            });

            for (const { item, stocks } of itemStocks) {
                let remainingQty = item.quantity;

                for (const stock of stocks) {
                    if (remainingQty === 0) break;

                    const deductQty = Math.min(stock.quantity, remainingQty);

                    await tx.stock.update({
                        where: { id: stock.id },
                        data: {
                            quantity: stock.quantity - deductQty
                        }
                    });

                    await tx.saleBillItem.create({
                        data: {
                            billId: saleBill.id,
                            productId: item.productId,
                            quantity: deductQty,
                            itemAmount: round2(deductQty * item.mrp),
                            mrp: item.mrp,
                            stockId: stock.id
                        }
                    });

                    remainingQty -= deductQty;
                }
            }

            return saleBill;
        });

        res.status(201).json({
            success: true,
            message: "Sale completed successfully",
            data: result
        });
    } catch (error) {
        console.error(error.message);
        res.status(400).json({
            error: error.message
        });
    }
});

module.exports = router;
