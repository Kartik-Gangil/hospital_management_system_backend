const express = require('express');
const router = express.Router();
const prisma = require('../controller/DB');
const multer = require('multer');
const storage = require('../multerConfig');
const upload = multer({ storage });
const fs = require('fs');
const path = require('path');

router.post('/:Pid', upload.array('file', 5), async (req, res) => {
    try {
        const { Pid } = req.params;
        const { name } = req.body;

        // Check for uploaded files
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ message: "No files uploaded" });
        }

        // Create an array of { name, path } objects for uploaded files
        const newFiles = req.files.map(file => ({
            name: name || file.originalname,
            path: file.path,
        }));

        // Check if a report already exists for this patient
        const exist = await prisma.report.findFirst({
            where: { patientId: parseInt(Pid) }
        });

        let data;
        if (!exist) {
            // Create new record if none exists
            data = await prisma.report.create({
                data: {
                    patientId: parseInt(Pid),
                    document: newFiles,
                },
            });
        } else {
            // Merge new files with existing ones
            const oldFiles = Array.isArray(exist.document) ? exist.document : [];
            const updatedFiles = [...oldFiles, ...newFiles];

            data = await prisma.report.update({
                where: { id: exist.id },
                data: { document: updatedFiles },
            });
        }

        return res.status(200).json(data);
    } catch (e) {
        console.error(e);
        return res.status(400).json({ message: "something went wrong", error: e.message });
    }
});

// Reports are kept as one list per patient (Report.document = [{ name, path }]).
// :index is the position in that list, as the patient dashboard shows it.
async function findReport(Pid, index) {
    const report = await prisma.report.findFirst({ where: { patientId: parseInt(Pid) } });
    const files = Array.isArray(report?.document) ? report.document : [];
    const i = parseInt(index);
    if (!report || Number.isNaN(i) || i < 0 || i >= files.length) return null;
    return { report, files, i };
}

// rename a report, and optionally replace its file
router.put('/:Pid/:index', upload.array('file', 1), async (req, res) => {
    try {
        const found = await findReport(req.params.Pid, req.params.index);
        if (!found) return res.status(404).json({ message: "Report not found" });
        const { report, files, i } = found;
        const name = String(req.body?.name ?? '').trim();
        const newFile = req.files?.[0];
        if (!name && !newFile) return res.status(400).json({ message: "Nothing to update" });

        const updated = [...files];
        updated[i] = {
            ...files[i],
            ...(name ? { name } : {}),
            ...(newFile ? { path: newFile.path } : {}),
        };
        const data = await prisma.report.update({ where: { id: report.id }, data: { document: updated } });
        if (newFile) removeFile(files[i]?.path);
        return res.status(200).json(data);
    } catch (e) {
        console.error(e);
        return res.status(400).json({ message: "something went wrong", error: e.message });
    }
});

// delete one report from the patient's list, and its file
router.delete('/:Pid/:index', async (req, res) => {
    try {
        const found = await findReport(req.params.Pid, req.params.index);
        if (!found) return res.status(404).json({ message: "Report not found" });
        const { report, files, i } = found;
        const updated = files.filter((_, k) => k !== i);
        const data = await prisma.report.update({ where: { id: report.id }, data: { document: updated } });
        removeFile(files[i]?.path);
        return res.status(200).json(data);
    } catch (e) {
        console.error(e);
        return res.status(400).json({ message: "something went wrong", error: e.message });
    }
});

// only ever delete files inside the uploads folder
function removeFile(filePath) {
    if (!filePath) return;
    const uploads = path.resolve(__dirname, '..', 'uploads');
    const full = path.resolve(__dirname, '..', filePath);
    if (!full.startsWith(uploads + path.sep)) return;
    fs.unlink(full, () => { });
}

module.exports = router;
