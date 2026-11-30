const express = require('express');
const router = express.Router();
const prisma = require('../controller/DB')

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
        roundOff = 0,
        discount = 0,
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

            // 🔹 Prepare bill items
            const billItemsData = items.map((item) => {

                const taxable = item.quantity * item.purchaseRate;
                const gstAmount = (taxable * item.gstPercent) / 100;
                const total = taxable + gstAmount;

                // 🔢 accumulate bill totals
                totalTaxable += taxable;
                totalGST += gstAmount;
                totalAmount += total;

                return {
                    productId: item.productId,
                    batchNo: item.batchNo,
                    expiryDate: new Date(item.expiryDate),
                    quantity: parseInt(item.quantity),
                    freeQty: parseInt(item.freeQty) || 0,
                    purchaseRate: parseInt(item.purchaseRate),
                    mrp: parseInt(item.mrp),
                    pack: parseInt(item.pack),
                    taxableAmount: parseInt(taxable), // ✅ item-level
                    gstPercent: parseInt(item.gstPercent),
                    gstAmount: parseInt(gstAmount),
                    totalAmount: parseInt(total)
                };
            });

            const cgstPayable = totalGST / 2;
            const sgstPayable = totalGST / 2;

            const netAmount =
                totalAmount - discount + roundOff;

            // 🔹 Create Purchase Bill
            const bill = await tx.purchaseBill.create({
                data: {
                    invoiceNo,
                    invoiceDate: new Date(invoiceDate),
                    supplierId,

                    taxableAmount: totalTaxable,
                    totalGST,
                    cgstPayable,
                    sgstPayable,
                    discount,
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

            // 🔹 Update Stock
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
                            purchaseRate: item.purchaseRate,
                            mrp: item.mrp
                        }
                    });
                } else {
                    await tx.stock.create({
                        data: {
                            productId: item.productId,
                            batchNo: item.batchNo,
                            expiryDate: item.expiryDate,
                            quantity: totalQty,
                            purchaseRate: item.purchaseRate,
                            mrp: item.mrp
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
        res.status(500).json({ error: "Failed to create Purchase Bill" });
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
    const { name, amount, phone, TotalAmount, discount, items } = req.body;
    if (!String(name ?? '').trim() || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Customer name and at least one item are required" });
    }

    try {
        const result = await prisma.$transaction(async (tx) => {

            // 1️⃣ Create sale bill
            const saleBill = await tx.saleBill.create({
                data: {
                    Customer_Name: name,
                    amount,
                    phone,
                    TotalAmount,
                    discount
                }
            });

            // 2️⃣ Process each product
            for (const item of items) {
                let remainingQty = item.quantity;

                // 3️⃣ Fetch stock batches (FEFO)
                const stocks = await tx.stock.findMany({
                    where: {
                        productId: item.productId,
                        quantity: { gt: 0 }
                    },
                    orderBy: {
                        expiryDate: 'asc'
                    }
                });

                const totalAvailable = stocks.reduce(
                    (sum, s) => sum + s.quantity, 0
                );

                // ❌ Not enough stock
                if (totalAvailable < remainingQty) {
                    throw new Error(
                        `Insufficient stock for product ${item.productId}`
                    );
                }

                // 4️⃣ Deduct batch-wise
                for (const stock of stocks) {
                    if (remainingQty === 0) break;

                    const deductQty = Math.min(stock.quantity, remainingQty);

                    await tx.stock.update({
                        where: { id: stock.id },
                        data: {
                            quantity: stock.quantity - deductQty
                        }
                    });

                    // 5️⃣ Save sale item (batch-wise)
                    await tx.saleBillItem.create({
                        data: {
                            billId: saleBill.id,
                            productId: item.productId,
                            quantity: deductQty,
                            itemAmount: item.amount,
                            mrp: parseInt(item.mrp),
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