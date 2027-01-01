
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

export default function AddSafetyNoticePage() {
    const [authority, setAuthority] = useState('');
    const [referenceNumber, setReferenceNumber] = useState('');
    const [noticeDate, setNoticeDate] = useState('');
    const [medicine, setMedicine] = useState('');
    const [manufacturer, setManufacturer] = useState('');
    const [batchNumber, setBatchNumber] = useState('');
    const [reason, setReason] = useState('');
    const [verified, setVerified] = useState(false);

    const [message, setMessage] = useState('');
    const [inventoryMessage, setInventoryMessage] = useState('');

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();

        if (!verified) {
            setMessage(
                'Please confirm that you have verified this notice against the issuing authority.'
            );
            return;
        }

        setMessage(
            'Form completed. Backend connection is not added yet, so the notice has not been saved.'
        );
    };

    const handleInventoryMatch = () => {
        setInventoryMessage(
            'Inventory matching will be available after the backend connection is added.'
        );
    };

    const handleBatchAction = (action: string) => {
        setInventoryMessage(
            `${action} is not available yet. The backend connection is required to perform this action.`
        );
    };

    const inputClass =
        'w-full rounded-lg border border-[#dfe7e0] bg-white px-3 py-3 text-sm text-[#263b30] outline-none focus:border-[#17794a] focus:ring-1 focus:ring-[#17794a]';

    const labelClass =
        'mb-2 block text-xs font-semibold text-[#405348]';

    return (
        <div className="min-h-screen bg-[#f5f8f5] p-5 text-[#173426] md:p-6">

            {/* Breadcrumb and heading */}
            <div className="mb-5">
                <Link
                    to="/dashboard/safety-notices"
                    className="text-xs font-semibold text-[#17794a] hover:underline"
                >
                    ← Safety Notices / Add notice
                </Link>

                <h1 className="mt-2 text-2xl font-bold">
                    Add Verified Medicine Safety Notice
                </h1>

                <p className="mt-1 text-xs text-[#718078]">
                    Enter details from a notice you have independently verified with the issuing authority.
                </p>
            </div>

            {/* Manual verification information */}
            <div className="mb-5 flex gap-3 rounded-xl border border-[#c9e1ed] bg-[#edf8fc] p-4">
                <span className="text-lg text-[#277c9b]">ⓘ</span>

                <div>
                    <h3 className="text-xs font-bold text-[#28677e]">
                        Manual verification and entry only
                    </h3>

                    <p className="mt-1 text-xs leading-5 text-[#557b89]">
                        AidFast does not have automatic NMRA integration unless an approved integration is implemented.
                        You are responsible for verifying the source and entering the notice accurately.
                        This form does not imply that notices are fetched automatically.
                    </p>
                </div>
            </div>

            {/* Main content */}
            <form onSubmit={handleSubmit}>

                <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.8fr_0.9fr]">

                    {/* Verified notice details */}
                    <section className="rounded-xl border border-[#e3eae4] bg-white p-5 shadow-sm md:p-6">

                        <h2 className="text-base font-bold text-[#233b2e]">
                            Verified notice details
                        </h2>

                        <p className="mb-5 mt-1 text-xs text-[#89968e]">
                            Fields marked by the workflow must match the source notice exactly.
                        </p>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">

                            {/* Authority */}
                            <div>
                                <label className={labelClass}>
                                    Authority / source *
                                </label>

                                <input
                                    type="text"
                                    required
                                    value={authority}
                                    onChange={e => setAuthority(e.target.value)}
                                    placeholder="Enter issuing authority"
                                    className={inputClass}
                                />
                            </div>

                            {/* Reference */}
                            <div>
                                <label className={labelClass}>
                                    Notice reference *
                                </label>

                                <input
                                    type="text"
                                    required
                                    value={referenceNumber}
                                    onChange={e => setReferenceNumber(e.target.value)}
                                    placeholder="Enter notice reference"
                                    className={inputClass}
                                />
                            </div>

                            {/* Notice date */}
                            <div>
                                <label className={labelClass}>
                                    Notice date *
                                </label>

                                <input
                                    type="date"
                                    required
                                    value={noticeDate}
                                    onChange={e => setNoticeDate(e.target.value)}
                                    className={inputClass}
                                />
                            </div>

                            {/* Status */}
                            <div>
                                <label className={labelClass}>
                                    Status
                                </label>

                                <input
                                    type="text"
                                    value="Open"
                                    readOnly
                                    className={`${inputClass} bg-[#f7f9f7] text-[#64766a]`}
                                />
                            </div>

                            {/* Medicine */}
                            <div>
                                <label className={labelClass}>
                                    Medicine *
                                </label>

                                <input
                                    type="text"
                                    required
                                    value={medicine}
                                    onChange={e => setMedicine(e.target.value)}
                                    placeholder="Enter medicine name"
                                    className={inputClass}
                                />
                            </div>

                            {/* Manufacturer */}
                            <div>
                                <label className={labelClass}>
                                    Manufacturer *
                                </label>

                                <input
                                    type="text"
                                    required
                                    value={manufacturer}
                                    onChange={e => setManufacturer(e.target.value)}
                                    placeholder="Enter manufacturer"
                                    className={inputClass}
                                />
                            </div>

                            {/* Batch number */}
                            <div className="md:col-span-2">
                                <label className={labelClass}>
                                    Batch number *
                                </label>

                                <input
                                    type="text"
                                    required
                                    value={batchNumber}
                                    onChange={e => setBatchNumber(e.target.value)}
                                    placeholder="Enter affected batch number"
                                    className={inputClass}
                                />
                            </div>

                            {/* Reason */}
                            <div className="md:col-span-2">
                                <label className={labelClass}>
                                    Reason *
                                </label>

                                <textarea
                                    required
                                    rows={4}
                                    value={reason}
                                    onChange={e => setReason(e.target.value)}
                                    placeholder="Enter the reason exactly as stated in the verified notice..."
                                    className={`${inputClass} resize-y`}
                                />
                            </div>
                        </div>

                        {/* Verification confirmation */}
                        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-[#cce5d5] bg-[#edf8f0] p-3">
                            <input
                                type="checkbox"
                                checked={verified}
                                onChange={e => setVerified(e.target.checked)}
                                className="mt-1 h-4 w-4 accent-[#17794a]"
                            />

                            <span className="text-xs leading-5 text-[#35664a]">
                                <strong>
                                    I verified this notice against the authority or an authorized source and confirm that the details above are accurate.
                                </strong>
                            </span>
                        </label>

                        {/* Inventory instruction */}
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                            <p className="text-[11px] text-[#89968e]">
                                Check the batch against current inventory before saving.
                            </p>

                            <button
                                type="button"
                                onClick={handleInventoryMatch}
                                className="rounded-lg bg-[#17794a] px-4 py-3 text-xs font-semibold text-white hover:bg-[#11623b]"
                            >
                                ↻ Match with inventory
                            </button>
                        </div>

                    </section>

                    {/* Right side panels */}
                    <div className="space-y-4">

                        {/* Inventory match results */}
                        <section className="rounded-xl border border-[#e3eae4] bg-white p-5 shadow-sm">

                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="text-sm font-bold text-[#233b2e]">
                                    Inventory match results
                                </h2>

                                <span className="rounded-full bg-[#fff1f1] px-3 py-1 text-[10px] font-bold text-[#bd5555]">
                                    Awaiting match
                                </span>
                            </div>

                            <p className="mb-4 mt-1 text-xs text-[#89968e]">
                                Match the affected batch against current inventory.
                            </p>

                            <div className="divide-y divide-[#e8eee9] rounded-lg border border-[#e3eae4] text-xs">

                                {[
                                    ['Medicine', medicine || 'Not entered'],
                                    ['Batch', batchNumber || 'Not entered'],
                                    ['Manufacturer', manufacturer || 'Not entered'],
                                    ['Current quantity', 'Not checked'],
                                    ['Expiry date', 'Not checked'],
                                    ['Current batch status', 'Not checked']
                                ].map(([label, value]) => (
                                    <div
                                        key={label}
                                        className="flex items-center justify-between gap-3 px-3 py-3"
                                    >
                                        <span className="text-[#718078]">
                                            {label}
                                        </span>

                                        <span className="text-right font-semibold text-[#405348]">
                                            {value}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {/* Inventory warning */}
                            <div className="mt-4 rounded-lg border border-[#f2d9a7] bg-[#fff7e8] p-3">
                                <p className="text-[11px] leading-5 text-[#96600e]">
                                    ⚠ Inventory details have not been checked yet.
                                    Confirm the authority's instructions before changing a batch's operational status.
                                </p>
                            </div>

                            {/* Batch actions */}
                            <div className="mt-3 grid grid-cols-2 gap-2">

                                <button
                                    type="button"
                                    onClick={() => handleBatchAction('Block Batch')}
                                    className="rounded-lg border border-[#f0d5d5] bg-[#fff4f4] px-3 py-3 text-[11px] font-bold text-[#b64d4d] hover:bg-[#ffeaea]"
                                >
                                    ⊘ Block Batch
                                </button>

                                <button
                                    type="button"
                                    onClick={() => handleBatchAction('Quarantine Batch')}
                                    className="rounded-lg border border-[#cce5d5] bg-white px-3 py-3 text-[11px] font-bold text-[#17794a] hover:bg-[#edf8f0]"
                                >
                                    ▣ Quarantine Batch
                                </button>

                            </div>

                            {inventoryMessage && (
                                <p
                                    role="status"
                                    className="mt-3 rounded-lg bg-[#f5f8f5] p-3 text-xs text-[#526258]"
                                >
                                    {inventoryMessage}
                                </p>
                            )}

                        </section>

                        {/* Before you save */}
                        <section className="rounded-xl border border-[#e3eae4] bg-white p-5 shadow-sm">

                            <h2 className="mb-3 text-sm font-bold text-[#233b2e]">
                                Before you save
                            </h2>

                            <ul className="space-y-3 text-xs text-[#526258]">
                                <li className="flex gap-2">
                                    <span className="font-bold text-[#17794a]">●</span>
                                    Authority and reference confirmed
                                </li>

                                <li className="flex gap-2">
                                    <span className="font-bold text-[#17794a]">●</span>
                                    Medicine, manufacturer, and batch checked
                                </li>

                                <li className="flex gap-2">
                                    <span className="font-bold text-[#17794a]">●</span>
                                    Reason transcribed without interpretation
                                </li>

                                <li className="flex gap-2">
                                    <span className="font-bold text-[#17794a]">●</span>
                                    Inventory action reviewed
                                </li>
                            </ul>

                        </section>

                    </div>
                </div>

                {/* Form message */}
                {message && (
                    <div
                        role="status"
                        className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
                    >
                        {message}
                    </div>
                )}

                {/* Bottom buttons */}
                <div className="mt-5 flex flex-wrap items-center justify-end gap-3">

                    <Link
                        to="/dashboard/safety-notices"
                        className="rounded-lg px-5 py-3 text-xs font-semibold text-[#526258] hover:bg-[#e9f0ea]"
                    >
                        Cancel
                    </Link>

                    <button
                        type="submit"
                        className="rounded-lg bg-[#17794a] px-5 py-3 text-xs font-semibold text-white shadow-sm hover:bg-[#11623b]"
                    >
                        ✓ Save Verified Notice
                    </button>

                </div>

            </form>
        </div>
    );
}
