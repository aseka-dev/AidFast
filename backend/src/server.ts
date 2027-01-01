
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';

import connectDB from './config/db';
import { assertRuntimeEnv } from './config/env';

import authRoutes from './routes/authRoutes';
import pharmacyRoutes from './routes/pharmacyRoutes';
import settingsRoutes from './routes/settingsRoutes';
import userRoutes from './routes/userRoutes';
import dashboardRoutes from './routes/dashboardRoutes';

import supplierRoutes from './routes/supplierRoutes';
import purchaseOrderRoutes from './routes/purchaseOrderRoutes';
import grnRoutes from './routes/grnRoutes';

import medicineRequestRoutes from './routes/medicineRequestRoutes';
import publicMedicineRoutes from './routes/publicMedicineRoutes';
import publicPharmacyRoutes from './routes/publicPharmacyRoutes';
import alertRoutes from './routes/alertRoutes';
import safetyRoutes from './routes/safetyRoutes';

import medicineRoutes from './routes/medicineRoutes';
import batchRoutes from './routes/batchRoutes';

import salesRoutes from './routes/salesRoutes';
import returnsRoutes from './routes/returnsRoutes';

import stockAdjustmentRoutes from './routes/stockAdjustmentRoutes';
import inventoryStatusRoutes from './routes/inventoryStatusRoutes';

import {
    authenticate,
    requireSelectedPharmacy
} from './middleware/authMiddleware';

import matchPharmacyParam from './middleware/matchPharmacyParam';
import errorHandler from './middleware/errorHandler';
import communityRequestRoutes from './routes/communityRequestRoutes';

if (require.main === module) dotenv.config({
    path: path.resolve(__dirname, '../.env')
});

export const app = express();

const allowedOrigins = (
    process.env.CORS_ORIGINS ||
    'http://localhost:5173,http://localhost:5174,http://localhost:8080'
)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

app.use(cors({
    origin: allowedOrigins,
    credentials: true
}));

app.use(express.json({ limit: '1mb' }));

app.get('/', (_req, res) => {
    res.send('Backend server is running!');
});

app.get('/api/health', (_req, res) => {
    res.status(200).json({
        success: true,
        message: 'AidFast Backend API is running',
        status: 'OK'
    });
});

// Legacy platform API routes
app.use('/api/auth', authRoutes);
app.use('/api/pharmacies', pharmacyRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/users', userRoutes);

// Member 5 — Alerts and Safety
app.use('/api/v1', alertRoutes);
app.use('/api/v1', safetyRoutes);
app.use('/api/v1', dashboardRoutes);

// Versioned platform API routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/pharmacies', pharmacyRoutes);
app.use('/api/v1/settings', settingsRoutes);
app.use('/api/v1/pharmacies/:pharmacyId/settings', settingsRoutes);
app.use('/api/v1/users', userRoutes);

// Member 2 — Stock Adjustment Management
app.use(
    '/api/v1/pharmacies/:pharmacyId/stock-adjustments',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    stockAdjustmentRoutes
);

// Member 2 — Inventory Status
app.use(
    '/api/v1/pharmacies/:pharmacyId/inventory',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    inventoryStatusRoutes
);

// Member 6 — Public Medicine Requests
app.use(
    '/api/v1/public/medicine-requests',
    medicineRequestRoutes
);

// Member 6 — Public Medicine Search
app.use(
    '/api/v1/public/medicines',
    publicMedicineRoutes
);

// Member 6 — Public Pharmacy Directory
app.use(
    '/api/v1/public/pharmacies',
    publicPharmacyRoutes
);

// Community Medicine Requests
app.use('/api/v1', communityRequestRoutes);

// Supplier API
app.use(
    '/api/v1/pharmacies/:pharmacyId/suppliers',
    supplierRoutes
);

app.use(
    '/api/v1/pharmacies/:pharmacyId/purchase-orders',
    purchaseOrderRoutes
);

// GRN API
app.use(
    '/api/v1/pharmacies/:pharmacyId/grns',
    grnRoutes
);

// Sales and Returns
app.use(
    '/api/v1/pharmacies/:pharmacyId/sales',
    salesRoutes
);

app.use(
    '/api/v1/pharmacies/:pharmacyId/returns',
    returnsRoutes
);

// Medicine Catalog API
app.use(
    '/api/v1/pharmacies/:pharmacyId/medicines',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    medicineRoutes
);

// Batch Management API
app.use(
    '/api/v1/pharmacies/:pharmacyId/batches',
    authenticate,
    requireSelectedPharmacy,
    matchPharmacyParam,
    batchRoutes
);

// 404 handler
app.use((_req, res) => {
    res.status(404).json({
        success: false,
        message: 'Route not found'
    });
});

// Centralized error handler
app.use(errorHandler);

const PORT = Number(process.env.PORT) || 8080;

const startServer = async () => {
    try {
        assertRuntimeEnv();
        await connectDB();

        app.listen(PORT, '0.0.0.0', () => {
            console.log(`AidFast server running on port ${PORT}`);
            console.log(`Health check: http://localhost:${PORT}/api/health`);
        });
    } catch (error) {
        console.error('Failed to start AidFast server:', error);
        process.exit(1);
    }
};

if (require.main === module) void startServer();
