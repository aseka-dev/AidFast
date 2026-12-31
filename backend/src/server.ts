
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
import stockAdjustmentRoutes from './routes/stockAdjustmentRoutes';

import salesRoutes from './routes/salesRoutes';
import returnsRoutes from './routes/returnsRoutes';


import inventoryStatusRoutes from './routes/inventoryStatusRoutes';

import {
  authenticate,
  requireSelectedPharmacy
} from './middleware/authMiddleware';

import matchPharmacyParam from './middleware/matchPharmacyParam';
import errorHandler from './middleware/errorHandler';
import securityHeaders from './middleware/securityHeaders';
import accessLogger from './middleware/accessLogger';
import communityRequestRoutes from './routes/communityRequestRoutes';

// Load environment variables from backend/.env
dotenv.config({
    path: path.resolve(__dirname, '../.env')
});

const app = express();

app.disable('x-powered-by');

// Trust first reverse proxy (Render/Vercel) so rate-limiters and audit IPs use the real client IP.
app.set('trust proxy', 1);

// Security hardening headers & structured access logs
app.use(securityHeaders);
app.use(accessLogger);

// Middleware
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:5174,http://localhost:8080')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
app.use(cors({
    origin: allowedOrigins,
    credentials: true
}));

app.use(express.json({ limit: '1mb' }));

// Test API route
app.get('/', (req, res) => {
    res.send('Backend server is running!');
});

// Health Check API
app.get('/api/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'AidFast Backend API is running',
        status: 'OK'
    });
});

 app.use('/api/auth', authRoutes);
  app.use('/api/pharmacies', pharmacyRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/users', userRoutes);
  
  // Alerts and Safety API (Member 5)
  app.use('/api/v1', alertRoutes);
  app.use('/api/v1', safetyRoutes);
  app.use('/api/v1', dashboardRoutes);
 
 // Versioned aliases for platform routes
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

// Member 2 — Inventory Status and Availability
app.use(
  '/api/v1/pharmacies/:pharmacyId/inventory',
  authenticate,
  requireSelectedPharmacy,
  matchPharmacyParam,
  inventoryStatusRoutes
);

 // Public Medicine Request API (Member 6)
app.use(
    '/api/v1/public/medicine-requests',
    medicineRequestRoutes
);

// Public Medicine Search API (Member 6)
app.use(
    '/api/v1/public/medicines',
    publicMedicineRoutes
);

// Public Pharmacy Directory API (Member 6)
app.use(
    '/api/v1/public/pharmacies',
    publicPharmacyRoutes
);

app.use('/api/v1', communityRequestRoutes);

// Supplier API
app.use(
    '/api/v1/pharmacies/:pharmacyId/suppliers',
    supplierRoutes
);

app.use('/api/v1/pharmacies/:pharmacyId/purchase-orders', purchaseOrderRoutes);

// GRN API
app.use(
    '/api/v1/pharmacies/:pharmacyId/grns',
    grnRoutes
);


app.use(
  "/api/v1/pharmacies/:pharmacyId/sales",
  salesRoutes
);

app.use(
  "/api/v1/pharmacies/:pharmacyId/returns",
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



app.use((_req, res) => {
    res.status(404).json({
        success: false,
        message: 'Route not found'
    });
});

// Centralized error handler
app.use(errorHandler);

// Server port
const PORT = Number(process.env.PORT) || 8080;

// Start server
const startServer = async () => {
    try {
        assertRuntimeEnv();
        await connectDB();

        app.listen(PORT, "0.0.0.0" , () => {
            console.log(`AidFast server running on port ${PORT}`);
            console.log(
                `Health check: http://localhost:${PORT}/api/health`
            );
        });
    } catch (error) {
        console.error('Failed to start AidFast server:', error);
        process.exit(1);
    }
};

startServer();