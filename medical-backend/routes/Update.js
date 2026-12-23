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

router.put('/saleBill/:id', async (req, res) => {
    const { id } = req.params;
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
            const oldItems = await tx.saleBillItem.findMany({
                where: { billId: id }
            });

            // Restore previously deducted stock batch-wise
            for (const item of oldItems) {
                if (!item.stockId) continue;
                await tx.stock.update({
                    where: { id: item.stockId },
                    data: {
                        quantity: { increment: item.quantity }
                    }
                });
            }

            await tx.saleBillItem.deleteMany({
                where: { billId: id }
            });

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

            await tx.saleBill.update({
                where: { id },
                data: {
                    Customer_Name: String(name).trim(),
                    amount: computedSubtotal,
                    phone: String(phone || '').trim(),
                    TotalAmount: computedTotal,
                    discount: discountAmount
                }
            });

            const today = startOfToday();

            for (const item of normalizedItems) {
                let remainingQty = item.quantity;

                const stocks = await tx.stock.findMany({
                    where: {
                        productId: item.productId,
                        quantity: { gt: 0 },
                        expiryDate: { gte: today }
                    },
                    orderBy: { expiryDate: 'asc' }
                });

                const totalAvailable = stocks.reduce((sum, s) => sum + s.quantity, 0);
                if (totalAvailable < remainingQty) {
                    const prod = await tx.product.findUnique({ where: { id: item.productId }, select: { name: true } });
                    throw new Error(`Insufficient non-expired stock for ${prod?.name || item.productId}. Available: ${totalAvailable}`);
                }

                for (const stock of stocks) {
                    if (remainingQty === 0) break;
                    const deductQty = Math.min(stock.quantity, remainingQty);

                    await tx.stock.update({
                        where: { id: stock.id },
                        data: { quantity: stock.quantity - deductQty }
                    });

                    await tx.saleBillItem.create({
                        data: {
                            billId: id,
                            productId: item.productId,
                            stockId: stock.id,
                            quantity: deductQty,
                            itemAmount: round2(deductQty * item.mrp),
                            mrp: item.mrp
                        }
                    });

                    remainingQty -= deductQty;
                }
            }

            return { success: true };
        });

        res.status(200).json({
            success: true,
            message: "Sale bill updated successfully",
            data: result
        });
    } catch (error) {
        console.error(error);
        res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

router.put('/purchaseBill/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const {
            invoiceNo,
            invoiceDate,
            supplierId,
            discount = 0,
            discountType = 'flat',
            discountValue = null,
            items
        } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, error: "At least one item is required" });
        }

        const result = await prisma.$transaction(async (tx) => {
            const existingBill = await tx.purchaseBill.findUnique({
                where: { id },
                include: { items: true }
            });

            if (!existingBill) {
                throw new Error('Purchase bill not found');
            }

            // Reverse old stock entries with underflow guard
            for (const item of existingBill.items) {
                const totalQty = item.quantity + (item.freeQty || 0);
                const stock = await tx.stock.findUnique({
                    where: {
                        productId_batchNo: {
                            productId: item.productId,
                            batchNo: item.batchNo
                        }
                    }
                });
                if (stock) {
                    const updatedQty = stock.quantity - totalQty;
                    if (updatedQty < 0) {
                        throw new Error(`Cannot reduce batch ${item.batchNo}: ${Math.abs(updatedQty)} unit(s) already sold`);
                    }
                    await tx.stock.update({
                        where: { id: stock.id },
                        data: { quantity: updatedQty }
                    });
                }
            }

            await tx.purchaseBillItem.deleteMany({
                where: { billId: id }
            });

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

            const updatedBill = await tx.purchaseBill.update({
                where: { id },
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
                    items: { create: billItemsData }
                },
                include: { items: true }
            });

            for (const item of updatedBill.items) {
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

            return updatedBill;
        });

        res.json({ success: true, message: 'Purchase bill updated successfully', data: result });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
});

router.put("/supplier/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { name, address, phone, email, gstNo, DLno } = req.body;
        await prisma.supplier.update({
            where: {
                id: id
            },
            data: {
                name,
                address,
                phone,
                email,
                gstNo,
                DLno
            }
        });
        return res.status(201).json({ message: "Supplier updated successfully" });
    } catch (error) {
        res.status(400).json({
            error: error.message
        });
    }
})

router.put("/medicine/:id", async (req, res) => {
    try {
        const { id } = req.params;
        const { name, supplierId, packing, mrp, Prate, ConvCASE, sgst, cgst, company, Tabs } = req.body;
        await prisma.product.update({
            where: {
                id:id
            },
            data: {
                name,
                packing,
                mrp: parseFloat(mrp),
                Prate: parseFloat(Prate),
                ConvCASE: parseFloat(ConvCASE),
                sgst: parseFloat(sgst),
                cgst: parseFloat(cgst),
                company,
                supplierId,
                Tabs
            }
        })
        return res.status(201).json({ message: "Product updated successfully" });
    } catch (error) {
        res.status(400).json({
            error: error.message
        });
    }
})


module.exports = router;
