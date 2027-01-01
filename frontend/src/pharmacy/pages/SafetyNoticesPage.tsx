
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiUrl, authenticatedFetch } from '../../shared/api';

type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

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

const PAGE_SIZE = 5;

export default function SafetyNoticesPage({
    canAct = true
}: {
    canAct?: boolean;
}) {
    const [rows, setRows] = useState<Notice[]>([]);
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('ALL');
    const [inventoryFilter, setInventoryFilter] = useState('ALL');
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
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
                apiUrl('/api/v1/safety-notices')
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
    }, []);

    useEffect(() => {
        const timer = window.setTimeout(() => { void loadNotices(true); }, 0);
        return () => window.clearTimeout(timer);
    }, [loadNotices]);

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

            // Inventory matching is not yet available in the current API.
            const matchesInventory = inventoryFilter === 'ALL';

            return matchesSearch && matchesStatus && matchesInventory;
        });
    }, [rows, search, status, inventoryFilter]);

    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const currentPage = Math.min(page, pages);

    const visible = filtered.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE
    );

    const verifyNotice = async (
        notice: Notice,
        action: 'verify' | 'reject'
    ) => {
        if (!canAct) return;

        const confirmed = window.confirm(
            `Are you sure you want to ${action} ${notice.referenceNumber}?`
        );

        if (!confirmed) return;

        setProcessing(notice._id);
        setError('');
        setSuccess('');

        try {
            const response = await authenticatedFetch(
                apiUrl(
                    `/api/v1/safety-notices/${notice._id}/${action}`
                ),
                { method: 'PATCH' }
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
                        onClick={() => void loadNotices()}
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
                    </select>

                    <button
                        type="button"
                        onClick={() => setPage(1)}
                        className="rounded-lg bg-[#17794a] px-5 py-3 text-sm font-semibold text-white hover:bg-[#11623b]"
                    >
                        Search
                    </button>
                </div>
            </section>

            {/* Records table */}
            <section className="overflow-hidden rounded-xl border border-[#e3eae4] bg-white shadow-sm">

                <div className="flex items-center justify-between gap-3 p-5">
                    <div>
                        <h2 className="font-bold text-[#233b2e]">
                            Verified safety notice records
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

                                        <td className="px-3 py-5 text-[#89968e]">
                                            Not checked
                                        </td>

                                        <td className="px-3 py-5">
                                            {canAct && notice.verificationStatus === 'PENDING' ? (
                                                <div className="flex flex-col gap-2">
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
                                                </div>
                                            ) : (
                                                <span className="text-[#89968e]">—</span>
                                            )}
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
        </div>
    );
}
