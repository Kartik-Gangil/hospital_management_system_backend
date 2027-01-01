require('dotenv').config();
const verifyToken = require('./middleware/verifyToken');
const { tenantMiddleware } = require('./middleware/tenantContext');
const express = require('express');
const cors = require('cors');
const app = express();
const medicalRoutes = require('./routes/routes');
const Update = require('./routes/Update')
const ListAll = require('./routes/ListAll')
const Delete = require('./routes/Delete')
const search = require('./routes/Search')
const analytics = require('./routes/Analytics')


app.use(express.json())
app.use(cors({
    origin: [
        "http://66.116.204.196",// for production
        "http://localhost:5173",
        "http://localhost:5000",
        "https://modieyehospital-fronted-1.vercel.app",
        "https://retinaflow-fronted.vercel.app",
        "https://retinaflow.creovateio.in",
    ]
}))

const PORT = process.env.PORT || 8003;

app.get('/', (req, res) => {
    res.send('Medical Backend is running');
});
app.get('/healthz', (_, res) => res.status(200).send('ok'));

app.use('/api', verifyToken, tenantMiddleware, medicalRoutes);
app.use('/api/update', verifyToken, tenantMiddleware, Update);
app.use('/api/list', verifyToken, tenantMiddleware, ListAll);
app.use('/api/delete', verifyToken, tenantMiddleware, Delete);
app.use('/api/search', verifyToken, tenantMiddleware, search);
app.use('/api/analytics', verifyToken, tenantMiddleware, analytics);

// Additional routes and middleware can be added here

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});