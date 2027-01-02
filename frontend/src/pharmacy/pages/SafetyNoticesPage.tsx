
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiUrl, authenticatedFetch } from '../../shared/api';
import { useAuth } from '../../shared/context/useAuth';

type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
type SafetyAction = 'BLOCK' | 'QUARANTINE' | 'RELEASE';

interface MedicineInfo {
    _id: string;
    name?: string;
    medicineName?: string;
    manufacturer?: string;
    brand?: string;
}

interface Notice {
    _id: string;
    medicineId: string | MedicineInfo;
    noticeType: 'RECALL' | 'REVOCATION' | 'OTHER';
    referenceNumber: string;
    source: string;
    sourceUrl?: string;
    noticeDate: string;
    description: string;
    affectedBatchNumbers: string[];
    verificationStatus: VerificationStatus;
}

interface BatchInfo {
    _id: string;
    batchNumber: string;
    currentQuantity: number;
    batchStatus: string;
    safetyStatus: string;
    expiryDate?: string;
}

interface SafetyMatch {
    _id: string;
    pharmacyId: string;
    safetyNoticeId: string | {
        _id: string;
        referenceNumber?: string;
        noticeType?: string;
        source?: string;
    };
    batchId: string | BatchInfo;
    matchStatus: string;
    actionTaken: string;
    matchedAt: string;
    reason?: string;
}

const PAGE_SIZE = 5;

const getId = (value: string | { _id: string } | undefined): string => {
    if (!value) return '';
    return typeof value === 'string' ? value : value._id;
};

export default function SafetyNoticesPage({
    canAct = true
}: {
    canAct?: boolean;
}) {
    const {
        currentPharmacy,
        token,
        user,
        hasPermission
    } = useAuth();

    const pharmacyId = currentPharmacy?.pharmacyId;

    const canVerify = canAct && hasPermission('safety:verify');
    const canReadMatches = hasPermission('safety:read');
    const canApplyActions = canAct && hasPermission('safety:action');

    const [rows, setRows] = useState<Notice[]>([]);
    const [matches, setMatches] = useState<SafetyMatch[]>([]);

    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('ALL');
    const [inventoryFilter, setInventoryFilter] = useState('ALL');
    const [page, setPage] = useState(1);

    const [loading, setLoading] = useState(true);
    const [matchesLoading, setMatchesLoading] = useState(false);
    const [processing, setProcessing] = useState<string | null>(null);

    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    const loadNotices = useCallback(async (initial = false) => {
        if (!initial) {
            setLoading(true);
            setError('');
        }

        try {
            const response = await authenticatedFetch(
                apiUrl('/api/v1/safety-notices'),
                {},
                token
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Unable to load notices');
            }

            setRows(Array.isArray(result.data) ? result.data : []);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : 'Unable to load safety notices'
            );
        } finally {
            setLoading(false);
        }
    }, [token]);

    const loadMatches = useCallback(async () => {
        if (!pharmacyId || !token || !canReadMatches) {
            setMatches([]);
            setMatchesLoading(false);
            return;
        }

        setMatchesLoading(true);

        try {
            const response = await authenticatedFetch(
                apiUrl(`/api/v1/pharmacies/${pharmacyId}/safety-matches`),
                {},
                token
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Unable to load inventory matches');
            }

            setMatches(Array.isArray(result.data) ? result.data : []);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : 'Unable to load inventory matches'
            );
        } finally {
            setMatchesLoading(false);
        }
    }, [pharmacyId, token, canReadMatches]);

    // Load notices after the component mounts.
    useEffect(() => {
        queueMicrotask(() => {
            void loadNotices(true);
        });
    }, [loadNotices]);

    // Load inventory matches after the component mounts.
    useEffect(() => {
        queueMicrotask(() => {
            void loadMatches();
        });
    }, [loadMatches]);

    const matchedNoticeIds = useMemo(
        () => new Set(matches.map(match => getId(match.safetyNoticeId))),
        [matches]
    );

    const filtered = useMemo(() => {
        const keyword = search.trim().toLowerCase();

        return rows.filter(notice => {
            const medicine =
                typeof notice.medicineId === 'object'
                    ? notice.medicineId
                    : null;

            const medicineName =
                medicine?.name || medicine?.medicineName || '';

            const manufacturer = medicine?.manufacturer || '';

            const matchesSearch =
                !keyword ||
                [
                    notice.referenceNumber,
                    notice.source,
                    notice.noticeType,
                    notice.description,
                    medicineName,
                    manufacturer,
                    ...(notice.affectedBatchNumbers || [])
                ].some(value =>
                    String(value).toLowerCase().includes(keyword)
                );

            const matchesStatus =
                status === 'ALL' ||
                notice.verificationStatus === status;

            const hasInventoryMatch = matchedNoticeIds.has(notice._id);

            const matchesInventory =
                inventoryFilter === 'ALL' ||
                (inventoryFilter === 'MATCHED' && hasInventoryMatch) ||
                (inventoryFilter === 'UNMATCHED' && !hasInventoryMatch);

            return matchesSearch && matchesStatus && matchesInventory;
        });
    }, [rows, search, status, inventoryFilter, matchedNoticeIds]);

    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const currentPage = Math.min(page, pages);

    const visible = filtered.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE
    );

    const refreshAll = async () => {
        await Promise.all([
            loadNotices(),
            loadMatches()
        ]);
    };

    const verifyNotice = async (
        notice: Notice,
        action: 'verify' | 'reject'
    ) => {
        if (!canVerify || !token) return;

        const confirmed = window.confirm(
            `Are you sure you want to ${action} ${notice.referenceNumber}?`
        );

        if (!confirmed) return;

        setProcessing(notice._id);
        setError('');
        setSuccess('');

        try {
            const response = await authenticatedFetch(
                apiUrl(`/api/v1/safety-notices/${notice._id}/${action}`),
                { method: 'PATCH' },
                token
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Action failed');
            }

            setSuccess(
                `Safety notice ${action === 'verify' ? 'verified' : 'rejected'} successfully.`
            );

            await loadNotices();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : 'Action failed'
            );
        } finally {
            setProcessing(null);
        }
    };

    const runMatching = async (notice: Notice) => {
        if (!canApplyActions || !pharmacyId || !token) return;

        if (notice.verificationStatus !== 'VERIFIED') {
            setError('Only verified notices can be matched.');
            return;
        }

        setProcessing(notice._id);
        setError('');
        setSuccess('');

        try {
            const response = await authenticatedFetch(
                apiUrl(
                    `/api/v1/pharmacies/${pharmacyId}/safety-notices/${notice._id}/match`
                ),
                { method: 'POST' },
                token
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Unable to run safety matching');
            }

            setSuccess(
                result.message ||
                `Safety matching completed. ${result.matchedCount ?? 0} matching batches found.`
            );

            await loadMatches();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : 'Safety matching failed'
            );
        } finally {
            setProcessing(null);
        }
    };

    const applySafetyAction = async (
        match: SafetyMatch,
        action: SafetyAction
    ) => {
        if (!canApplyActions || !pharmacyId || !token) return;

        const batchId = getId(match.batchId);
        const safetyNoticeId = getId(match.safetyNoticeId);

        if (!batchId || !safetyNoticeId) {
            setError('Batch or safety notice information is missing.');
            return;
        }

        const reason = window.prompt(
            `Enter a reason for ${action.toLowerCase()} action (minimum 3 characters):`
        );

        if (reason === null) return;

        if (reason.trim().length < 3) {
            setError('Please enter a reason with at least 3 characters.');
            return;
        }

        if (reason.trim().length > 500) {
            setError('Reason must not exceed 500 characters.');
            return;
        }

        const confirmed = window.confirm(
            `Confirm ${action} for batch ${typeof match.batchId === 'string'
                ? match.batchId
                : match.batchId.batchNumber}?`
        );

        if (!confirmed) return;

        setProcessing(match._id);
        setError('');
        setSuccess('');

        try {
            const response = await authenticatedFetch(
                apiUrl(
                    `/api/v1/pharmacies/${pharmacyId}/safety-matches/${match._id}/action`
                ),
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        action,
                        reason: reason.trim(),
                        batchId,
                        safetyNoticeId
                    })
                },
                token
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Unable to apply safety action');
            }

            setSuccess(
                `${action} action successfully applied to the affected batch.`
            );

            await loadMatches();
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : 'Unable to apply safety action'
            );
        } finally {
            setProcessing(null);
        }
    };

    const getMedicine = (notice: Notice) => {
        if (typeof notice.medicineId === 'string') {
            return {
                name: notice.medicineId,
                manufacturer: 'Not available'
            };
        }

        return {
            name:
                notice.medicineId?.name ||
                notice.medicineId?.medicineName ||
                notice.medicineId?._id ||
                'Unknown medicine',
            manufacturer:
                notice.medicineId?.manufacturer ||
                notice.medicineId?.brand ||
                'Not available'
        };
    };

    const getStatus = (value: VerificationStatus) => {
        const styles = {
            PENDING: 'bg-amber-50 text-amber-700',
            VERIFIED: 'bg-emerald-50 text-emerald-700',
            REJECTED: 'bg-red-50 text-red-700'
        };

        return (
            <span className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${styles[value]}`}>
                {value === 'PENDING'
                    ? 'Open'
                    : value === 'VERIFIED'
                        ? 'Verified'
                        : 'Rejected'}
            </span>
        );
    };

    if (!user || !token || !currentPharmacy) {
        return (
            <div className="p-6 text-[#173426]">
                Sign in and select a pharmacy to manage safety notices.
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-[#f5f8f5] p-5 text-[#173426] md:p-6">

            {/* Header */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold">
                        Medicine Safety Notices & Recall Management
                    </h1>

                    <p className="mt-1 text-sm text-[#718078]">
                        Verify, record, and act on medicine safety notices and affected batches.
                    </p>

                    <p className="mt-1 text-xs text-[#89968e]">
                        Selected pharmacy: {currentPharmacy.pharmacyName}
                    </p>
                </div>

                <Link
                    to="/dashboard/safety-notices/new"
                    className="rounded-lg bg-[#17794a] px-5 py-3 text-sm font-semibold text-white hover:bg-[#11623b]"
                >
                    + Add Safety Notice
                </Link>
            </div>

            {/* Verification warning */}
            <div className="mb-5 flex gap-3 rounded-xl border border-[#f2d9a7] bg-[#fff7e8] p-4">
                <span className="text-lg text-[#b77919]">⚠</span>

                <div>
                    <p className="text-xs font-bold text-[#96600e]">
                        Verification is required before entry
                    </p>

                    <p className="mt-1 text-xs text-[#9b742f]">
                        Confirm every notice against the issuing authority
                        or an authorized source before adding it to AidFast.
                        Recording a notice does not mean it was fetched automatically.
                    </p>
                </div>
            </div>

            {/* Messages */}
            {error && (
                <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                    {error}
                    <button
                        type="button"
                        onClick={() => void refreshAll()}
                        className="ml-3 font-semibold underline"
                    >
                        Retry
                    </button>
                </div>
            )}

            {success && (
                <div role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                    {success}
                </div>
            )}

            {/* Search and filters */}
            <section className="mb-5 rounded-xl border border-[#e3eae4] bg-white p-4 shadow-sm">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">

                    <input
                        type="search"
                        value={search}
                        onChange={event => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                        placeholder="Medicine, batch number, notice reference, or authority..."
                        className="rounded-lg border border-[#dfe7e0] px-3 py-3 text-sm outline-none focus:border-[#17794a]"
                    />

                    <select
                        value={status}
                        onChange={event => {
                            setStatus(event.target.value);
                            setPage(1);
                        }}
                        className="rounded-lg border border-[#dfe7e0] px-3 py-3 text-sm"
                    >
                        <option value="ALL">All statuses</option>
                        <option value="PENDING">Open</option>
                        <option value="VERIFIED">Verified</option>
                        <option value="REJECTED">Rejected</option>
                    </select>

                    <select
                        value={inventoryFilter}
                        onChange={event => {
                            setInventoryFilter(event.target.value);
                            setPage(1);
                        }}
                        className="rounded-lg border border-[#dfe7e0] px-3 py-3 text-sm"
                    >
                        <option value="ALL">All inventory results</option>
                        <option value="MATCHED">Matched</option>
                        <option value="UNMATCHED">Not matched</option>
                    </select>

                    <button
                        type="button"
                        onClick={() => {
                            setPage(1);
                            void refreshAll();
                        }}
                        className="rounded-lg bg-[#17794a] px-5 py-3 text-sm font-semibold text-white hover:bg-[#11623b]"
                    >
                        Refresh
                    </button>
                </div>
            </section>

            {/* Records table */}
            <section className="overflow-hidden rounded-xl border border-[#e3eae4] bg-white shadow-sm">

                <div className="flex items-center justify-between gap-3 p-5">
                    <div>
                        <h2 className="font-bold text-[#233b2e]">
                            Safety notice records
                        </h2>

                        <p className="mt-1 text-xs text-[#89968e]">
                            Showing {filtered.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}
                            –{Math.min(currentPage * PAGE_SIZE, filtered.length)}
                            {' '}of {filtered.length} notices
                        </p>
                    </div>

                    <span className="text-xs text-[#89968e]">
                        Live database records
                    </span>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[1150px] text-left text-xs">

                        <thead className="bg-[#f5f8f5] text-[10px] uppercase tracking-wide text-[#718078]">
                            <tr>
                                {[
                                    'Notice reference',
                                    'Authority / Source',
                                    'Notice date',
                                    'Medicine',
                                    'Manufacturer',
                                    'Batch number',
                                    'Reason',
                                    'Status',
                                    'Inventory match',
                                    'Actions'
                                ].map(item => (
                                    <th key={item} className="px-3 py-4 font-semibold">
                                        {item}
                                    </th>
                                ))}
                            </tr>
                        </thead>

                        <tbody>
                            {loading && (
                                <tr>
                                    <td colSpan={10} className="p-10 text-center">
                                        Loading safety notices...
                                    </td>
                                </tr>
                            )}

                            {!loading && visible.length === 0 && (
                                <tr>
                                    <td colSpan={10} className="p-10 text-center text-[#718078]">
                                        No safety notices found.
                                    </td>
                                </tr>
                            )}

                            {!loading && visible.map(notice => {
                                const medicine = getMedicine(notice);
                                const isMatched = matchedNoticeIds.has(notice._id);

                                return (
                                    <tr
                                        key={notice._id}
                                        className="border-t border-[#e8eee9] hover:bg-[#fafcfa]"
                                    >
                                        <td className="px-3 py-5 font-bold text-[#17794a]">
                                            {notice.referenceNumber}
                                        </td>

                                        <td className="px-3 py-5">
                                            {notice.source}
                                            {notice.sourceUrl && (
                                                <a
                                                    href={notice.sourceUrl}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="ml-1 text-[#17794a] underline"
                                                >
                                                    View source
                                                </a>
                                            )}
                                        </td>

                                        <td className="whitespace-nowrap px-3 py-5">
                                            {new Date(notice.noticeDate).toLocaleDateString()}
                                        </td>

                                        <td className="px-3 py-5 font-semibold">
                                            {medicine.name}
                                        </td>

                                        <td className="px-3 py-5">
                                            {medicine.manufacturer}
                                        </td>

                                        <td className="px-3 py-5 font-semibold">
                                            {notice.affectedBatchNumbers?.length
                                                ? notice.affectedBatchNumbers.join(', ')
                                                : 'Not specified'}
                                        </td>

                                        <td className="max-w-[190px] px-3 py-5">
                                            {notice.description}
                                        </td>

                                        <td className="px-3 py-5">
                                            {getStatus(notice.verificationStatus)}
                                        </td>

                                        <td className="px-3 py-5">
                                            {canReadMatches ? (
                                                <span className={isMatched
                                                    ? 'font-semibold text-emerald-700'
                                                    : 'text-[#89968e]'}>
                                                    {isMatched ? 'Matched' : 'Not matched'}
                                                </span>
                                            ) : (
                                                <span className="text-[#89968e]">No access</span>
                                            )}
                                        </td>

                                        <td className="px-3 py-5">
                                            <div className="flex flex-col gap-2">
                                                {canVerify && notice.verificationStatus === 'PENDING' && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            disabled={processing === notice._id}
                                                            onClick={() => void verifyNotice(notice, 'verify')}
                                                            className="font-semibold text-[#17794a] hover:underline disabled:opacity-50"
                                                        >
                                                            Verify
                                                        </button>

                                                        <button
                                                            type="button"
                                                            disabled={processing === notice._id}
                                                            onClick={() => void verifyNotice(notice, 'reject')}
                                                            className="font-semibold text-red-600 hover:underline disabled:opacity-50"
                                                        >
                                                            Reject
                                                        </button>
                                                    </>
                                                )}

                                                {canApplyActions && notice.verificationStatus === 'VERIFIED' && (
                                                    <button
                                                        type="button"
                                                        disabled={processing === notice._id}
                                                        onClick={() => void runMatching(notice)}
                                                        className="font-semibold text-blue-700 hover:underline disabled:opacity-50"
                                                    >
                                                        {processing === notice._id
                                                            ? 'Matching...'
                                                            : 'Run Matching'}
                                                    </button>
                                                )}

                                                {(!canVerify || notice.verificationStatus !== 'PENDING') &&
                                                    (!canApplyActions || notice.verificationStatus !== 'VERIFIED') && (
                                                        <span className="text-[#89968e]">—</span>
                                                    )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8eee9] px-5 py-4">

                    <span className="text-xs text-[#718078]">
                        {filtered.length} total safety notices
                    </span>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            disabled={currentPage === 1}
                            onClick={() => setPage(currentPage - 1)}
                            className="h-8 min-w-8 rounded-lg border border-[#e3eae4] disabled:opacity-40"
                        >
                            ‹
                        </button>

                        {Array.from({ length: pages }, (_, index) => index + 1)
                            .map(number => (
                                <button
                                    key={number}
                                    type="button"
                                    onClick={() => setPage(number)}
                                    className={`h-8 min-w-8 rounded-lg text-xs font-semibold ${
                                        currentPage === number
                                            ? 'bg-[#17794a] text-white'
                                            : 'border border-[#e3eae4] hover:bg-[#f5f8f5]'
                                    }`}
                                >
                                    {number}
                                </button>
                            ))}
                        
                        <button
                            type="button"
                            disabled={currentPage === pages}
                            onClick={() => setPage(currentPage + 1)}
                            className="h-8 min-w-8 rounded-lg border border-[#e3eae4] disabled:opacity-40"
                        >
                            ›
                        </button>
                    </div>
                </footer>
            </section>

            {/* Matched inventory batches */}
            {canReadMatches && (
                <section className="mt-6 overflow-hidden rounded-xl border border-[#e3eae4] bg-white shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 p-5">
                        <div>
                            <h2 className="font-bold text-[#233b2e]">
                                Matched inventory batches
                            </h2>
                            <p className="mt-1 text-xs text-[#89968e]">
                                Inventory matches for {currentPharmacy.pharmacyName}
                            </p>
                        </div>

                        <button
                            type="button"
                            disabled={matchesLoading}
                            onClick={() => void loadMatches()}
                            className="rounded-lg border border-[#dfe7e0] px-4 py-2 text-xs font-semibold hover:bg-[#f5f8f5] disabled:opacity-50"
                        >
                            {matchesLoading ? 'Loading...' : 'Refresh matches'}
                        </button>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[950px] text-left text-xs">
                            <thead className="bg-[#f5f8f5] text-[10px] uppercase tracking-wide text-[#718078]">
                                <tr>
                                    <th className="px-4 py-4">Batch number</th>
                                    <th className="px-4 py-4">Notice reference</th>
                                    <th className="px-4 py-4">Current quantity</th>
                                    <th className="px-4 py-4">Batch status</th>
                                    <th className="px-4 py-4">Safety status</th>
                                    <th className="px-4 py-4">Action taken</th>
                                    <th className="px-4 py-4">Safety actions</th>
                                </tr>
                            </thead>

                            <tbody>
                                {matchesLoading && (
                                    <tr>
                                        <td colSpan={7} className="p-8 text-center">
                                            Loading matched batches...
                                        </td>
                                    </tr>
                                )}

                                {!matchesLoading && matches.length === 0 && (
                                    <tr>
                                        <td colSpan={7} className="p-8 text-center text-[#718078]">
                                            No inventory matches found. Verify a notice and run matching to check affected batches.
                                        </td>
                                    </tr>
                                )}

                                {!matchesLoading && matches.map(match => {
                                    const batch =
                                        typeof match.batchId === 'object'
                                            ? match.batchId
                                            : null;

                                    const reference =
                                        typeof match.safetyNoticeId === 'object'
                                            ? match.safetyNoticeId.referenceNumber
                                            : match.safetyNoticeId;

                                    return (
                                        <tr
                                            key={match._id}
                                            className="border-t border-[#e8eee9]"
                                        >
                                            <td className="px-4 py-4 font-semibold">
                                                {batch?.batchNumber || 'Unavailable'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {reference || 'Unavailable'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {batch?.currentQuantity ?? '—'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {batch?.batchStatus || '—'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {batch?.safetyStatus || '—'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {match.actionTaken || 'NONE'}
                                            </td>

                                            <td className="px-4 py-4">
                                                {canApplyActions ? (
                                                    <div className="flex flex-wrap gap-2">
                                                        <button
                                                            type="button"
                                                            disabled={processing === match._id}
                                                            onClick={() => void applySafetyAction(match, 'BLOCK')}
                                                            className="rounded bg-amber-100 px-2 py-1 font-semibold text-amber-800 disabled:opacity-50"
                                                        >
                                                            Block
                                                        </button>

                                                        <button
                                                            type="button"
                                                            disabled={processing === match._id}
                                                            onClick={() => void applySafetyAction(match, 'QUARANTINE')}
                                                            className="rounded bg-red-100 px-2 py-1 font-semibold text-red-700 disabled:opacity-50"
                                                        >
                                                            Quarantine
                                                        </button>

                                                        <button
                                                            type="button"
                                                            disabled={processing === match._id}
                                                            onClick={() => void applySafetyAction(match, 'RELEASE')}
                                                            className="rounded bg-emerald-100 px-2 py-1 font-semibold text-emerald-700 disabled:opacity-50"
                                                        >
                                                            Release
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <span className="text-[#89968e]">View only</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}
        </div>
    );
}
