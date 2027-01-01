const { PrismaClient } = require('../generated/prisma');
const { getTenantContext } = require('../middleware/tenantContext');

const TENANT_MODELS = new Set(['Supplier', 'Product', 'PurchaseBill', 'Stock', 'SaleBill', 'template']);

const READ_WHERE_OPS = new Set([
    'findMany',
    'findFirst',
    'findFirstOrThrow',
    'count',
    'groupBy',
    'aggregate',
    'updateMany',
    'deleteMany',
]);

function makeScopedPrisma(baseClient) {
    return baseClient.$extends({
        query: {
            $allModels: {
                async $allOperations({ model, operation, args, query }) {
                    const { hospitalId, isSuperAdmin } = getTenantContext();
                    // Super Admin without an explicit ?hospitalId= filter sees all hospitals.
                    // Hospital-scoped users always have hospitalId set from their JWT.
                    if (!TENANT_MODELS.has(model) || !hospitalId) {
                        return query(args);
                    }

                    const safeArgs = args ? { ...args } : {};

                    if (READ_WHERE_OPS.has(operation)) {
                        safeArgs.where = { ...(safeArgs.where || {}), hospitalId };
                        return query(safeArgs);
                    }

                    if (operation === 'create') {
                        safeArgs.data = { ...(safeArgs.data || {}), hospitalId };
                        return query(safeArgs);
                    }

                    if (operation === 'createMany' && Array.isArray(safeArgs.data)) {
                        safeArgs.data = safeArgs.data.map((row) => ({ ...row, hospitalId }));
                        return query(safeArgs);
                    }

                    if (operation === 'findUnique' || operation === 'findUniqueOrThrow') {
                        const result = await query(safeArgs);
                        if (result && result.hospitalId && result.hospitalId !== hospitalId) {
                            return null;
                        }
                        return result;
                    }

                    if (operation === 'update' || operation === 'delete') {
                        const existing = await baseClient[model.charAt(0).toLowerCase() + model.slice(1)].findUnique({
                            where: safeArgs.where,
                            select: { hospitalId: true },
                        });
                        if (existing && existing.hospitalId && existing.hospitalId !== hospitalId) {
                            const err = new Error('Forbidden: Record belongs to a different hospital');
                            err.statusCode = 403;
                            throw err;
                        }
                        if (operation === 'update' && safeArgs.data && isSuperAdmin === false) {
                            // Prevent changing hospitalId via update payload
                            safeArgs.data = { ...safeArgs.data, hospitalId };
                        }
                        return query(safeArgs);
                    }

                    if (operation === 'upsert') {
                        safeArgs.create = { ...(safeArgs.create || {}), hospitalId };
                        safeArgs.update = { ...(safeArgs.update || {}), hospitalId };
                        return query(safeArgs);
                    }

                    return query(safeArgs);
                },
            },
        },
    });
}

const globalForPrisma = global;
const basePrisma =
    globalForPrisma.basePrisma ||
    new PrismaClient({
        log: ['error', 'warn'],
    });

if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.basePrisma = basePrisma;
}

const prisma = globalForPrisma.prisma || makeScopedPrisma(basePrisma);
if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = prisma;
}

module.exports = prisma;
