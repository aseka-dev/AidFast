
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  getAlerts,
  getAlertSummary,
  recomputeAlerts,
  acknowledgeAlert,
  resolveAlert
} from '../services/alertsApi';

import type {
  AlertRecord,
  AlertSummary
} from '../services/alertsApi';

type Tab = 'all' | 'expiry' | 'low' | 'out' | 'safety';

const emptySummary: AlertSummary = {
  total: 0,
  open: 0,
  acknowledged: 0,
  resolved: 0,
  byType: {},
  byLevel: {}
};

function getPharmacyId(): string {
  return (
    localStorage.getItem('aidfast_pharmacy_id') ||
    localStorage.getItem('selectedPharmacyId') ||
    ''
  );
}

const levelStyles: Record<string, string> = {
  INFO: 'bg-blue-50 text-blue-700',
  ALERT: 'bg-yellow-50 text-yellow-700',
  WARNING: 'bg-orange-50 text-orange-700',
  CRITICAL: 'bg-red-50 text-red-700',
  EXPIRED: 'bg-gray-100 text-gray-700'
};

export default function ExpiryStockAlerts() {
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [summary, setSummary] = useState<AlertSummary>(emptySummary);
  const [tab, setTab] = useState<Tab>('all');
  const [loading, setLoading] = useState(() => Boolean(getPharmacyId()));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(() =>
    getPharmacyId() ? '' : 'Please select a pharmacy before viewing alerts.'
  );

  const loadAlerts = useCallback(async (initial = false) => {
    const pharmacyId = getPharmacyId();

    if (!pharmacyId) {
      if (!initial) {
        setError('Please select a pharmacy before viewing alerts.');
        setLoading(false);
      }
      return;
    }

    try {
      if (!initial) setError('');

      const [alertData, summaryData] = await Promise.all([
        getAlerts(pharmacyId),
        getAlertSummary(pharmacyId)
      ]);

      setError('');
      setAlerts(alertData);
      setSummary(summaryData);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load alerts.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAlerts();
    }, 0);

    const timer = window.setTimeout(() => { void loadAlerts(true); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAlerts]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((alert) => {
      switch (tab) {
        case 'expiry':
          return alert.alertType === 'EXPIRY';
        case 'low':
          return alert.alertType === 'LOW_STOCK';
        case 'out':
          return alert.alertType === 'OUT_OF_STOCK';
        case 'safety':
          return alert.alertType === 'RECALL_MATCH';
        default:
          return true;
      }
    });
  }, [alerts, tab]);

  const handleRecompute = async () => {
    const pharmacyId = getPharmacyId();

    if (!pharmacyId) {
      setError('Please select a pharmacy first.');
      return;
    }

    try {
      setWorking(true);
      setError('');

      await recomputeAlerts(pharmacyId);
      await loadAlerts();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to recompute alerts.'
      );
    } finally {
      setWorking(false);
    }
  };

  const handleStatusUpdate = async (
    alertId: string,
    action: 'acknowledge' | 'resolve'
  ) => {
    const pharmacyId = getPharmacyId();

    try {
      setWorking(true);
      setError('');

      if (action === 'acknowledge') {
        await acknowledgeAlert(pharmacyId, alertId);
      } else {
        await resolveAlert(pharmacyId, alertId);
      }

      await loadAlerts();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update alert.'
      );
    } finally {
      setWorking(false);
    }
  };

  const handleExport = () => {
    const headers = [
      'Alert Type',
      'Alert Level',
      'Message',
      'Status',
      'Created At'
    ];

    const rows = filteredAlerts.map((alert) => [
      alert.alertType,
      alert.expiryCategory || alert.alertLevel,
      alert.message,
      alert.status,
      alert.createdAt
    ]);

    const escapeCsv = (value: string) =>
      `"${String(value).replace(/"/g, '""')}"`;

    const csv = [headers, ...rows]
      .map((row) => row.map(escapeCsv).join(','))
      .join('\n');

    const blob = new Blob([csv], {
      type: 'text/csv;charset=utf-8;'
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = 'aidfast-alerts.csv';
    link.click();

    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 p-6 text-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">
            Expiry & Stock Alerts
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Monitor expiry, stock and safety alerts for your pharmacy.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleExport}
            disabled={filteredAlerts.length === 0}
            className="rounded-lg border border-green-700 px-4 py-2 text-sm font-semibold text-green-700 disabled:opacity-40"
          >
            Export CSV
          </button>

          <button
            onClick={handleRecompute}
            disabled={working}
            className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {working ? 'Processing...' : 'Recompute Alerts'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Alerts', value: summary.total },
          { label: 'Open Alerts', value: summary.open },
          { label: 'Acknowledged', value: summary.acknowledged },
          { label: 'Resolved', value: summary.resolved }
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
          >
            <p className="text-sm text-gray-500">{item.label}</p>
            <p className="mt-2 text-3xl font-bold">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 border-b">
        {([
          ['all', 'All Alerts'],
          ['expiry', 'Expiry'],
          ['low', 'Low Stock'],
          ['out', 'Out of Stock'],
          ['safety', 'Safety']
        ] as [Tab, string][]).map(([value, label]) => (
          <button
            key={value}
            onClick={() => setTab(value)}
            className={`border-b-2 px-4 py-3 text-sm font-semibold ${
              tab === value
                ? 'border-green-700 text-green-700'
                : 'border-transparent text-gray-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b p-5">
          <h2 className="font-bold">Alert Records</h2>
          <span className="text-sm text-gray-500">
            {filteredAlerts.length} records
          </span>
        </div>

        {loading ? (
          <p className="p-8 text-center text-gray-500">
            Loading alerts...
          </p>
        ) : filteredAlerts.length === 0 ? (
          <p className="p-8 text-center text-gray-500">
            No alerts found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[750px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="p-4">Alert Message</th>
                  <th className="p-4">Type</th>
                  <th className="p-4">Level</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Date</th>
                  <th className="p-4">Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredAlerts.map((alert) => {
                  const level =
                    alert.expiryCategory || alert.alertLevel;

                  return (
                    <tr key={alert._id} className="border-t">
                      <td className="max-w-sm p-4">
                        {alert.message}
                      </td>

                      <td className="p-4">
                        {alert.alertType.replace(/_/g, ' ')}
                      </td>

                      <td className="p-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            levelStyles[level] || levelStyles.INFO
                          }`}
                        >
                          {level}
                        </span>
                      </td>

                      <td className="p-4">{alert.status}</td>

                      <td className="p-4">
                        {new Date(alert.createdAt).toLocaleDateString()}
                      </td>

                      <td className="p-4">
                        <div className="flex gap-3">
                          {alert.status === 'OPEN' && (
                            <button
                              disabled={working}
                              onClick={() =>
                                handleStatusUpdate(
                                  alert._id,
                                  'acknowledge'
                                )
                              }
                              className="font-semibold text-blue-700 disabled:opacity-40"
                            >
                              Acknowledge
                            </button>
                          )}

                          {alert.status !== 'RESOLVED' && (
                            <button
                              disabled={working}
                              onClick={() =>
                                handleStatusUpdate(
                                  alert._id,
                                  'resolve'
                                )
                              }
                              className="font-semibold text-green-700 disabled:opacity-40"
                            >
                              Resolve
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
