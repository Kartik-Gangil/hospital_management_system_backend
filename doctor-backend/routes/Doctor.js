const express = require('express');
const { config } = require('dotenv');
const prisma = require('../controller/DB');
const router = express.Router()
const multer = require('multer');
const storage = require('../multerConfig');
const upload = multer({ storage })
const verifyToken = require('../middleware/verifyToken')
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

// Never send password hashes back to the client
const safe = (d) => { if (!d) return d; const { Password, ...rest } = d; return rest; };
const isHash = (p) => typeof p === 'string' && /^\$2[aby]\$/.test(p);
config();


router.post("/addDoctor", verifyToken, upload.array("files", 5), async (req, res) => {
    try {
        const { email, Password, FullName, Department, Designation, Gender, Phone, Address, State, City , branch } = req.body;

        const missing = ['email', 'Password', 'FullName', 'Designation', 'Gender'].filter(k => !String(req.body[k] ?? '').trim());
        if (missing.length) {
            return res.status(400).json({ message: `Missing required fields: ${missing.join(', ')}` })
        }

        const Email = await prisma.doctor.findUnique({
            where: {
                email
            }
        })
        if (Email) {
            return res.status(400).json({ message: "use valid email , user already exist or email is incorrect" })
        }

        const data = await prisma.doctor.create({
            data: {
                email, Password: await bcrypt.hash(Password, 10), FullName, Department: Department || undefined, Designation, Gender, Phone, Address, State, City, branch
            }
        })

        return res.status(200).json({ message: "doctor add successfully", data: safe(data) });

    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
})




// get doctor details
router.get("/:id", verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const data = await prisma.doctor.findUnique({
            where: {
                id
            }
        });
        return res.status(200).json(safe(data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});
// update the specific doctor
router.put("/:id", verifyToken, upload.array('files', 5), async (req, res) => {
    try {
        const { email, Password, FullName, Department, Designation, Gender, Phone, Address, State, City, Document } = req.body;
        const { id } = req.params;
        const data = await prisma.doctor.update({
            where: {
                id
            },
            data: {
                email, Password: Password ? await bcrypt.hash(Password, 10) : undefined, FullName, Department, Designation, Gender, Phone, Address, State, City, Document
            }
        });
        return res.status(200).json(safe(data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// delete the specific doctor
router.delete("/:id", verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        console.log(req.user)
        const data = await prisma.doctor.delete({
            where: {
                id
            }
        });
        return res.status(200).json(data);
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// get all doctors
router.get("/get/allDoctors", verifyToken, async (req, res) => {
    try {
        const data = await prisma.doctor.findMany({
            where: {
                Designation: { in: ['Doctor', 'CONSULTANT'] }
            },
            // stable order, so an edited doctor keeps its row
            orderBy: { created_at: 'asc' }
        });
        return res.status(200).json(data.map(safe));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

router.get("/get/allUsers", verifyToken, async (req, res) => {
    try {
        const data = await prisma.doctor.findMany({ orderBy: { created_at: 'asc' } });
        return res.status(200).json(data.map(safe));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});


// login route for doctor
router.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        const data = await prisma.doctor.findUnique({
            where: {
                email
            }
        })
        if (!data) {
            return res.status(401).json({ message: "Invalid email or password" });
        }

        // check password
        // bcrypt hashes; older rows may still hold a plaintext password, which is upgraded on first login
        const ok = isHash(data.Password) ? await bcrypt.compare(String(password ?? ''), data.Password) : data.Password === password;
        if (!ok) {
            return res.status(401).json({ message: "Invalid email or password" });
        }
        if (!isHash(data.Password)) {
            await prisma.doctor.update({ where: { id: data.id }, data: { Password: await bcrypt.hash(password, 10) } });
        }

        // generate token
        jwt.sign(
            { id: data.id },
            process.env.JWT_SECRET,
            (err, token) => {
                if (err) {
                    return res.status(500).json({ error: err.message });
                }
                return res.status(200).json({ token, id: data.id , designation : data.Designation});
            }
        );
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
})








module.exports = router