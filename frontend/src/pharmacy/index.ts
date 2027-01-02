// Pharmacy Portal Domain Exports

// Auth
export { default as LoginPage } from './auth/LoginPage';
export { default as ProtectedRoute } from './auth/ProtectedRoute';

// Layout
export { default as DashboardHeader } from './layout/DashboardHeader';
export { default as DashboardSidebar } from './layout/DashboardSidebar';
export { default as DashboardLayout } from './layout/DashboardLayout';
export { default as PharmacySwitcher } from './components/PharmacySwitcher';

// Pages
export { default as DashboardOverview } from './pages/DashboardOverview';
export { default as SettingsPage } from './pages/SettingsPage';
export { default as DistributorsPage } from './pages/DistributorsPage';
export { default as NewGrnPage } from './pages/NewGrnPage';
export { default as GrnRegisterPage } from './pages/GrnRegisterPage';
export { default as GrnVerificationPage } from './pages/GrnVerificationPage';
export { default as GrnDetailsPage } from './pages/GrnDetailsPage';
export { default as MedicinesPage } from './pages/MedicinesPage';
export { default as SalesPage } from './pages/SalesPage';
export { default as ReturnsPage } from './pages/ReturnsPage';
export {
  InventoryPage,
  PurchasingPage,
  TransactionsPage,
  AlertsPage,
  CommunityDemandPage
} from './pages/ModulePages';
export { default as ReportsPage } from './pages/ReportsPage';

// M5: Expiry & Stock Alerts
export { default as ExpiryStockAlerts } from './pages/ExpiryStockAlerts';

// M5: Safety Notices
export { default as SafetyNoticesPage } from './pages/SafetyNoticesPage';


// M6: Community Request Response Management
export { default as CommunityRequestsPage } from './pages/CommunityRequestsPage';

export { default as AddSafetyNoticePage } from './pages/AddSafetyNoticePage';
