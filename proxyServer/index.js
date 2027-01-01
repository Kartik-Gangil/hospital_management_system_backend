const path = require("path");
const cors = require("cors");
const express = require("express");
const { config } = require("dotenv");
const { createProxyMiddleware } = require("http-proxy-middleware");
const jwt = require("jsonwebtoken");

// config({ path: path.join(__dirname, '.env') }); // Load env from parent directory
config()
const HOST = process.env.HOST || "localhost";  // or your desired host
const PORT = process.env.PORT || 5000;  // or your desired port

const app = express(); app.use(cors({
    origin: [
        "http://66.116.204.196",
        "http://localhost:5173",
        "https://modieyehospital-fronted-1.vercel.app",
        "https://retinaflow-fronted.vercel.app", // for production
        "https://retinaflow.creovateio.in", // for production
    ],
    allowedHeaders: ["Content-Type", "Authorization", "x-hospital-id"],
}));  // Enable CORS for all routes
// app.use(express.json()); // Parse JSON bodies

// Every API call needs a valid login token, except login itself and health checks.
const PUBLIC_PATHS = [/^\/doctor\/api\/v1\/login\/?$/, /\/healthz\/?$/];
app.use((req, res, next) => {
    if (req.method === "OPTIONS" || PUBLIC_PATHS.some((re) => re.test(req.path))) return next();
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "Unauthorized: Token missing" });
    try {
        jwt.verify(header.slice(7), process.env.JWT_SECRET);
        return next();
    } catch (err) {
        return res.status(401).json({ error: "Invalid or expired token" });
    }
});

// doctor Service
app.use("/doctor", createProxyMiddleware({
    target: process.env.DOCTOR_URL,
    changeOrigin: true,
    pathRewrite: { "^/doctor": "" },
}));

// patient Service
app.use("/patient", createProxyMiddleware({
    target: process.env.PATIENT_URL,
    changeOrigin: true,
    pathRewrite: { "^/patient": "" },
}));
app.use("/medical", createProxyMiddleware({
    target: process.env.MEDICAL_URL,
    changeOrigin: true,
    pathRewrite: { "^/medical": "" },
}));

app.listen(PORT, HOST, () => {
    console.log("API Gateway running on port 5000");

});
