/*
 * Create the first super user (an Admin) when the database has none,
 * and hash any doctor passwords that are still stored in plaintext.
 *
 * Usage (from doctor-backend/):
 *   SUPERUSER_EMAIL=admin@hospital.com SUPERUSER_PASSWORD='StrongPass123' npm run create-superuser
 *
 * Optional env: SUPERUSER_NAME (default "Super Admin"), SUPERUSER_BRANCH, SUPERUSER_GENDER (Male|Female|Other, default Other).
 * Values can also come from .env. Safe to run on every deploy: it does nothing when an Admin already exists.
 */
require("dotenv").config();
const bcrypt = require("bcrypt");
const prisma = require("../controller/DB");

const isHash = (p) => typeof p === "string" && /^\$2[aby]\$/.test(p);

async function hashPlaintextPasswords() {
    const users = await prisma.doctor.findMany({ select: { id: true, Password: true } });
    let n = 0;
    for (const u of users) {
        if (u.Password && !isHash(u.Password)) {
            await prisma.doctor.update({ where: { id: u.id }, data: { Password: await bcrypt.hash(u.Password, 10) } });
            n++;
        }
    }
    console.log(n ? `Hashed ${n} plaintext password(s).` : "All passwords are already hashed.");
}

async function createSuperUser() {
    const existing = await prisma.doctor.findFirst({ where: { Designation: "SUPER_ADMIN" }, select: { email: true } });
    if (existing) {
        console.log(`Super user already exists (${existing.email}). Nothing to create.`);
        return;
    }

    const email = (process.env.SUPERUSER_EMAIL || "").trim().toLowerCase();
    const password = process.env.SUPERUSER_PASSWORD || "";
    if (!email && !password) {
        console.log("Skipping super user seed: SUPERUSER_EMAIL and SUPERUSER_PASSWORD are not set.");
        return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Set SUPERUSER_EMAIL to a valid email.");
    if (password.length < 8) throw new Error("Set SUPERUSER_PASSWORD (at least 8 characters).");

    const taken = await prisma.doctor.findUnique({ where: { email } });
    if (taken) throw new Error(`${email} is already used by a non-admin account. Pick another SUPERUSER_EMAIL.`);

    const gender = ["Male", "Female", "Other"].includes(process.env.SUPERUSER_GENDER) ? process.env.SUPERUSER_GENDER : "Other";
    await prisma.doctor.create({
        data: {
            email,
            Password: await bcrypt.hash(password, 10),
            FullName: process.env.SUPERUSER_NAME || "Super Admin",
            Designation: "SUPER_ADMIN",
            hospitalId: null,
            isActive: true,
            permissions: ["analytics.view"],
            Gender: gender,
            branch: process.env.SUPERUSER_BRANCH || null,
        },
    });
    console.log(`Created super user ${email}.`);
}

(async () => {
    try {
        await hashPlaintextPasswords();
        await createSuperUser();
    } catch (err) {
        console.error("create-superuser failed:", err.message);
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
})();
