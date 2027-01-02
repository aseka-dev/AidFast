
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, authenticatedFetch } from '../../shared/api';
import { useAuth } from '../../shared/context/useAuth';

type Tone = 'low' | 'expiry' | 'safety' | 'demand';

const TONES: Record<Tone, { box: string; num: string; cta: string; tag: string }> = {
    low: { box: 'border-[#f3dfa0] bg-[#fff4d6]', num: 'text-[#d98e0b]', cta: 'text-[#c98507]', tag: 'text-[#d98e0b]' },
    expiry: { box: 'border-[#f0b9c0] bg-[#fbe8ea]', num: 'text-[#c42b3a]', cta: 'text-[#c42b3a]', tag: 'text-[#c42b3a]' },
    safety: { box: 'border-[#d3dee3] bg-[#e8eef1]', num: 'text-[#4f6b7a]', cta: 'text-[#5b7686]', tag: 'text-[#4f6b7a]' },
    demand: { box: 'border-[#d9c6f0] bg-[#f1e8fb]', num: 'text-[#7a3fc4]', cta: 'text-[#7a3fc4]', tag: 'text-[#7a3fc4]' },
};

interface DashboardData {
    totalMedicines: number;
    activeBatches: number;
    totalStockQuantity: number;
    lowStockMedicines: number;
    outOfStockMedicines: number;
    expiredBatches: number;
    expiringSoonBatches: number;
    criticalExpiryBatches: number;
    restrictedBatches: number;
    openAlerts: number;
}

interface AlertRecord {
    _id: string;
    alertType: string;
    alertLevel: string;
    message: string;
    createdAt: string;
}

interface CommunityRequestRecord {
    requestId: string;
    medicineName: string;
    submittedAt: string;
}

interface StockMovementRecord {
    _id: string;
    medicineId?: { medicineName?: string; brandTradeName?: string };
    batchId?: { batchNumber?: string };
    performedBy?: { fullName?: string };
    movementType: string;
    quantityDelta: number;
    occurredAt: string;
}

const EMPTY_DASHBOARD: DashboardData = {
    totalMedicines: 0,
    activeBatches: 0,
    totalStockQuantity: 0,
    lowStockMedicines: 0,
    outOfStockMedicines: 0,
    expiredBatches: 0,
    expiringSoonBatches: 0,
    criticalExpiryBatches: 0,
    restrictedBatches: 0,
    openAlerts: 0,
};

const ALERT_TONE: Record<string, Tone> = {
    LOW_STOCK: 'low',
    OUT_OF_STOCK: 'low',
    EXPIRY: 'expiry',
    RECALL_MATCH: 'safety',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ---------- shared class sets ---------- */
const card = 'rounded-2xl border border-[#e2e8e3] bg-white p-5 shadow-sm';
const headLink = 'text-xs font-semibold text-[#17794a] hover:underline focus-visible:outline-2 focus-visible:outline-[#17794a]';
const muted = 'text-xs text-[#6b7a70]';
const selectCls = 'h-9 w-full min-w-[110px] rounded-lg border border-[#cfd8d2] bg-white px-2.5 text-xs text-[#14291d]';
const th = 'px-2 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[#6b7a70]';
const td = 'border-t border-[#e2e8e3] px-2 py-3.5 align-middle';

/* ---------- corrected Donut chart ---------- */
function Donut({ total, slices }: {
    total: number;
    slices: { label: string; pct: number; color: string }[];
}) {
    const r = 70;
    const c = 2 * Math.PI * r;

    const chartSlices = slices.filter((slice) => slice.pct > 0).map((s, index, visibleSlices) => {
        const previousTotal = visibleSlices
            .slice(0, index)
            .reduce((sum, item) => sum + item.pct, 0);

        const len = (s.pct / 100) * c;

        return {
            ...s,
            len,
            offset: (previousTotal / 100) * c,
        };
    });

    return (
        <svg
            viewBox="0 0 180 180"
            className="h-44 w-44 shrink-0"
            role="img"
            aria-label="Stock status distribution"
        >
            <g transform="rotate(-90 90 90)">
                {chartSlices.map((s) => (
                    <circle
                        key={s.label}
                        cx="90"
                        cy="90"
                        r={r}
                        fill="none"
                        stroke={s.color}
                        strokeWidth="22"
                        strokeDasharray={`${s.len} ${c - s.len}`}
                        strokeDashoffset={-s.offset}
                    />
                ))}
            </g>

            <text
                x="90"
                y="92"
                textAnchor="middle"
                fontSize="24"
                fontWeight="700"
                fill="#14291d"
            >
                {total.toLocaleString()}
            </text>

            <text
                x="90"
                y="110"
                textAnchor="middle"
                fontSize="9"
                fill="#6b7a70"
            >
                Total medicines
            </text>
        </svg>
    );
}

export default function M5DashboardOverview({ userName }: { userName?: string } = {}) {
    const { token, user, currentPharmacy } = useAuth();
    const pharmacyId = currentPharmacy?.pharmacyId;
    const displayName = userName || user?.fullName || '';
    const [dashboard, setDashboard] = useState<DashboardData | null>(null);
    const [alerts, setAlerts] = useState<AlertRecord[]>([]);
    const [requests, setRequests] = useState<CommunityRequestRecord[]>([]);
    const [movements, setMovements] = useState<StockMovementRecord[]>([]);
    const [safetyAlertCount, setSafetyAlertCount] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [period, setPeriod] = useState('Monthly');
    const now = new Date();
    const [month, setMonth] = useState(MONTHS[now.getMonth()]);
    const [year, setYear] = useState(String(now.getFullYear()));

    useEffect(() => {
        if (!token || !pharmacyId) return;
        const controller = new AbortController();
        const root = `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}`;
        const load = async () => {
            try {
                const [overviewResponse, alertsResponse, requestsResponse, safetyAlertsResponse, movementsResponse] = await Promise.all([
                    authenticatedFetch(`${root}/dashboard/overview`, { signal: controller.signal }, token),
                    authenticatedFetch(`${root}/alerts?status=OPEN&limit=5`, { signal: controller.signal }, token),
                    authenticatedFetch(`${root}/community-requests`, { signal: controller.signal }, token),
                    authenticatedFetch(`${root}/alerts?status=OPEN&alertType=RECALL_MATCH&limit=1`, { signal: controller.signal }, token),
                    authenticatedFetch(`${root}/stock-movements?limit=5`, { signal: controller.signal }, token),
                ]);
                const [overview, alertResult, requestResult, safetyAlertResult, movementResult] = await Promise.all([
                    overviewResponse.json(), alertsResponse.json(), requestsResponse.json(), safetyAlertsResponse.json(), movementsResponse.json(),
                ]);
                if (!overviewResponse.ok || !overview.success) throw new Error(overview.message || 'Unable to load dashboard metrics.');
                if (!alertsResponse.ok || !alertResult.success) throw new Error(alertResult.message || 'Unable to load recent alerts.');
                if (!requestsResponse.ok || !requestResult.success) throw new Error(requestResult.message || 'Unable to load community requests.');
                if (!safetyAlertsResponse.ok || !safetyAlertResult.success) throw new Error(safetyAlertResult.message || 'Unable to load safety alerts.');
                if (!movementsResponse.ok || !movementResult.success) throw new Error(movementResult.message || 'Unable to load stock movements.');
                if (controller.signal.aborted) return;
                setDashboard(overview.data as DashboardData);
                setAlerts(Array.isArray(alertResult.data) ? alertResult.data : []);
                setRequests(Array.isArray(requestResult.requests) ? requestResult.requests : []);
                setSafetyAlertCount(Number(safetyAlertResult.pagination?.total) || 0);
                setMovements(Array.isArray(movementResult.data) ? movementResult.data : []);
            } catch (requestError) {
                if (!controller.signal.aborted) setError(requestError instanceof Error ? requestError.message : 'Unable to load dashboard data.');
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        };
        void load();
        return () => controller.abort();
    }, [token, pharmacyId]);

    const metrics = dashboard ?? EMPTY_DASHBOARD;
    const isLoading = loading && Boolean(token && pharmacyId);
    const inStockCount = Math.max(0, metrics.totalMedicines - metrics.lowStockMedicines - metrics.outOfStockMedicines);
    const slices = [
        { label: 'In Stock', count: inStockCount, color: '#2e8b57' },
        { label: 'Low Stock', count: metrics.lowStockMedicines, color: '#e39b1b' },
        { label: 'Out of Stock', count: metrics.outOfStockMedicines, color: '#d63b3b' },
    ].map((slice) => ({ ...slice, pct: metrics.totalMedicines ? (slice.count / metrics.totalMedicines) * 100 : 0 }));
    const stats: { tone: Tone; label: string; value: number | null; note: string; cta: string; to: string }[] = [
        { tone: 'low', label: 'Low Stock', value: metrics.lowStockMedicines, note: 'Medicines below threshold', cta: 'Requires attention', to: '/dashboard/alerts' },
        { tone: 'expiry', label: 'Critical Expiry', value: metrics.criticalExpiryBatches, note: 'Batches inside the configured critical window', cta: 'Requires attention', to: '/dashboard/alerts' },
        { tone: 'safety', label: 'Safety Alerts', value: safetyAlertCount, note: 'Open recall match alerts', cta: 'Review notices', to: '/dashboard/safety-notices' },
        { tone: 'demand', label: 'Community Demand', value: requests.length, note: 'Requests routed to this pharmacy', cta: 'Unavailable medicines', to: '/dashboard/community-requests' },
    ];
    const demand = Object.values(requests.reduce<Record<string, { medicine: string; last: string; count: number }>>((groups, request) => {
        const key = request.medicineName.trim() || 'Medicine unavailable';
        const existing = groups[key];
        const submittedAt = request.submittedAt || '';
        groups[key] = {
            medicine: key,
            last: !existing || submittedAt > existing.last ? submittedAt : existing.last,
            count: (existing?.count || 0) + 1,
        };
        return groups;
    }, {})).sort((a, b) => b.count - a.count).slice(0, 4);

    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    return (
        <div className="flex flex-col gap-5 p-6 text-[#14291d]">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold">{greeting}{displayName ? `, ${displayName}` : ''}</h1>
                    <p className="mt-1 text-sm text-[#6b7a70]">Here is your pharmacy overview for today.</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    <Link to="/dashboard/medicines" className="rounded-lg border border-[#cfd8d2] bg-white px-4 py-2.5 text-sm font-semibold hover:bg-[#f4f7f5]">+ Add Medicine</Link>
                    <Link to="/dashboard/purchasing/new-grn" className="rounded-lg bg-[#17794a] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#0f5c35]">+ Receive Stock (GRN)</Link>
                </div>
            </div>

            {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {stats.map((s) => (
                    <Link key={s.label} to={s.to} className={`flex flex-col rounded-2xl border p-5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-[#17794a] ${TONES[s.tone].box}`}>
                        <span className="text-sm text-[#4b5a50]">{s.label}</span>
                        <b className={`mt-2 text-3xl ${TONES[s.tone].num}`}>{isLoading || s.value === null ? '—' : s.value.toLocaleString()}</b>
                        <small className="mt-1 text-xs text-[#6b7a70]">{isLoading ? 'Loading pharmacy data...' : s.note}</small>
                        <em className={`mt-3 border-t border-black/10 pt-3 text-xs font-semibold not-italic ${TONES[s.tone].cta}`}>{s.cta}</em>
                    </Link>
                ))}
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.45fr_1fr]">
                <section className={card}>
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="text-lg font-bold">Stock Status Overview</h2>
                        <Link to="/dashboard/inventory" className={headLink}>View Inventory</Link>
                    </div>
                    <p className={`mt-1 ${muted}`}>Current stock distribution from pharmacy records.</p>
                    <div className="mt-3 flex flex-wrap gap-3">
                        {([
                            ['Period', period, setPeriod, ['Weekly', 'Monthly', 'Yearly']],
                            ['Month', month, setMonth, MONTHS],
                            ['Year', year, setYear, [String(now.getFullYear() - 1), String(now.getFullYear())]]
                        ] as [string, string, (v: string) => void, string[]][]).map(([label, value, set, options]) => (
                            <label key={label} className="flex flex-col gap-1 text-[11px] text-[#6b7a70]">
                                {label}
                                <select aria-label={`${label} filter`} disabled className={`${selectCls} cursor-not-allowed opacity-60`} value={value} onChange={(e) => set(e.target.value)}>
                                    {options.map((o) => <option key={o}>{o}</option>)}
                                </select>
                            </label>
                        ))}
                    </div>
                    <p className="mt-2 text-[11px] text-[#6b7a70]">Date filters are unavailable for the current dashboard snapshot API.</p>
                    <div className="mt-6 flex flex-wrap items-center gap-8">
                        {isLoading ? <p role="status" className="flex h-44 w-44 items-center justify-center rounded-full border-[22px] border-[#e7ece8] text-sm text-[#6b7a70]">Loading...</p> : <Donut total={metrics.totalMedicines} slices={slices} />}
                        <ul className="min-w-[220px] flex-1 space-y-4 text-sm">
                            {slices.map((s) => (
                                <li key={s.label} className="flex items-center gap-3">
                                    <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                                    <span className="flex-1 text-[#4b5a50]">{s.label}</span>
                                    <b>{s.pct.toFixed(1)}%</b>
                                </li>
                            ))}
                            <li className="flex items-center gap-3">
                                <i className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#9b2335]" />
                                <span className="flex-1 text-[#4b5a50]">Blocked / Quarantined</span>
                                <b>{isLoading ? '—' : `${metrics.restrictedBatches} batches`}</b>
                            </li>
                        </ul>
                    </div>
                </section>

                <section className={card}>
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="text-lg font-bold">Recent Alerts</h2>
                        <Link to="/dashboard/alerts" className={headLink}>View Alerts</Link>
                    </div>
                    <p className={`mt-1 ${muted}`}>Safety, stock, expiry, and demand updates.</p>
                    <ul className="mt-3">
                        {isLoading ? <li className="border-t border-[#e2e8e3] py-3 text-sm text-[#6b7a70]">Loading alerts...</li> : alerts.length === 0 ? <li className="border-t border-[#e2e8e3] py-3 text-sm text-[#6b7a70]">No open alerts.</li> : alerts.map((alert) => {
                            const tone = ALERT_TONE[alert.alertType] || 'safety';
                            return <li key={alert._id} className="border-t border-[#e2e8e3] py-3 first:border-t-0">
                                <div className="flex items-center justify-between">
                                    <span className={`text-[10px] font-bold uppercase tracking-wide ${TONES[tone].tag}`}>{alert.alertType.replaceAll('_', ' ')}</span>
                                    <time className="text-[11px] text-[#6b7a70]">{new Date(alert.createdAt).toLocaleString()}</time>
                                </div>
                                <strong className="mt-1.5 block text-sm">{alert.alertLevel}</strong>
                                <p className="mt-1 text-xs text-[#6b7a70]">{alert.message}</p>
                            </li>;
                        })}
                    </ul>
                </section>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]">
                <section className={card}>
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="text-lg font-bold">Recent Stock Movement</h2>
                        <Link to="/dashboard/inventory" className={headLink}>View Inventory</Link>
                    </div>
                    <p className={`mt-1 ${muted}`}>Latest inventory changes across the pharmacy.</p>
                    <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[720px] border-collapse text-xs">
                            <thead className="bg-[#f4f7f5]">
                                <tr>
                                    {['Medicine', 'Brand / Trade Name', 'Movement Type', 'Quantity', 'Batch No.', 'Performed By', 'Date'].map((h) => (
                                        <th key={h} className={th}>{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {(isLoading || movements.length === 0) && <tr>
                                    <td className={`${td} text-center text-[#6b7a70]`} colSpan={7}>
                                        {isLoading ? 'Loading stock movements...' : 'No stock movements found.'}
                                    </td>
                                </tr>}
                                {movements.map((movement) => (
                                    <tr key={movement._id}>
                                        <td className={`${td} max-w-[190px] font-bold`}>{movement.medicineId?.medicineName || 'Medicine unavailable'}</td>
                                        <td className={td}>{movement.medicineId?.brandTradeName || '—'}</td>
                                        <td className={`${td} font-semibold text-[#17794a]`}>{movement.movementType.replaceAll('_', ' ')}</td>
                                        <td className={`${td} font-semibold ${movement.quantityDelta > 0 ? 'text-[#1b7a4b]' : 'text-[#b45309]'}`}>{movement.quantityDelta > 0 ? '+' : ''}{movement.quantityDelta}</td>
                                        <td className={td}>{movement.batchId?.batchNumber || '—'}</td>
                                        <td className={td}>{movement.performedBy?.fullName || 'User unavailable'}</td>
                                        <td className={td}>{new Date(movement.occurredAt).toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className={card}>
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="text-lg font-bold">Community Demand</h2>
                        <Link to="/dashboard/community-requests" className={headLink}>View Requests</Link>
                    </div>
                    <p className={`mt-1 ${muted}`}>Most requested medicines from requests routed to this pharmacy.</p>
                    <ul className="mt-3">
                        {!isLoading && demand.length === 0 && <li className="border-t border-[#e2e8e3] py-3 text-sm text-[#6b7a70]">No community requests have been routed to this pharmacy.</li>}
                        {isLoading && <li className="border-t border-[#e2e8e3] py-3 text-sm text-[#6b7a70]">Loading community requests...</li>}
                        {demand.map((d) => (
                            <li key={d.medicine} className="flex items-center justify-between gap-3 border-t border-[#e2e8e3] py-3 first:border-t-0">
                                <div>
                                    <strong className="block text-sm">{d.medicine}</strong>
                                    <small className="text-[11px] text-[#6b7a70]">Last requested {d.last ? new Date(d.last).toLocaleDateString() : 'Date unavailable'}</small>
                                </div>
                                <span className="flex items-center gap-1.5 rounded-full bg-[#ece1fa] px-3 py-1.5 text-sm font-semibold text-[#6d35b8]">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                                        <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8" />
                                        <path d="M22 21v-2a4 4 0 0 0-3-3.9" />
                                        <path d="M16 3.1a4 4 0 0 1 0 7.8" />
                                    </svg>
                                    {d.count}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <p className="mt-2 rounded-lg bg-[#f5f2f9] px-3 py-3 text-xs text-[#6d35b8]">{isLoading ? 'Loading routed request count...' : `${requests.length} routed request${requests.length === 1 ? '' : 's'} in the current request list.`}</p>
                </section>
            </div>
        </div>
    );
}
