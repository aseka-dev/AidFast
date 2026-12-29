
import React, { useState } from 'react';

interface PharmacyResponse {
  pharmacyName: string;
  responseStatus:
    | 'AVAILABLE'
    | 'LOW_AVAILABILITY'
    | 'OUT_OF_STOCK'
    | 'UNABLE_TO_CONFIRM';
  responseMessage?: string;
  respondedAt: string;
}

interface TrackingResult {
  requestReference: string;
  medicineName: string;
  preferredBrandTradeName?: string;
  strength?: string;
  dosageForm?: string;
  preferredTownArea?: string;
  requestStatus:
    | 'SUBMITTED'
    | 'ROUTED'
    | 'RESPONSES_RECEIVED'
    | 'CLOSED'
    | 'CANCELLED';
  submittedAt: string;
  updatedAt: string;
  pharmacyResponses: PharmacyResponse[];
}

const inputClass =
  'w-full border border-gray-200 rounded-md px-4 py-3 text-sm text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500';

const statusLabels: Record<string, string> = {
  SUBMITTED: 'Request Submitted',
  ROUTED: 'Sent to Pharmacies',
  RESPONSES_RECEIVED: 'Responses Received',
  CLOSED: 'Request Closed',
  CANCELLED: 'Request Cancelled',
};

const responseLabels: Record<string, string> = {
  AVAILABLE: 'Available',
  LOW_AVAILABILITY: 'Low Availability',
  OUT_OF_STOCK: 'Out of Stock',
  UNABLE_TO_CONFIRM: 'Unable to Confirm',
};

const responseColors: Record<string, string> = {
  AVAILABLE: 'bg-emerald-100 text-emerald-800',
  LOW_AVAILABILITY: 'bg-yellow-100 text-yellow-800',
  OUT_OF_STOCK: 'bg-red-100 text-red-800',
  UNABLE_TO_CONFIRM: 'bg-gray-100 text-gray-700',
};

const TrackRequest: React.FC = () => {
  const [requestReference, setRequestReference] = useState('');
  const [trackingToken, setTrackingToken] = useState('');
  const [result, setResult] = useState<TrackingResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleTrack = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    setError('');
    setResult(null);
    setLoading(true);

    try {
      const response = await fetch(
        `${import.meta.env.VITE_API_URL || 'http://localhost:5000'}/api/v1/public/medicine-requests/track`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requestReference: requestReference.trim(),
            trackingToken: trackingToken.trim(),
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || 'Unable to retrieve request status.'
        );
      }

      setResult(data.data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to track your request. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleString();
  };

  return (
    <div className="bg-white text-[#103f35] min-h-screen">

      {/* Page Heading */}
      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 mb-3">
            Community Request Service
          </p>

          <h1 className="text-4xl font-light">
            Track Your Medicine Request
          </h1>

          <p className="text-gray-500 mt-4 max-w-xl">
            Enter your request reference and private tracking token
            to view your request status and pharmacy responses.
          </p>
        </div>
      </section>

      <main className="max-w-4xl mx-auto px-6 py-12">

        {/* Tracking Form */}
        <section className="bg-[#f6f8f7] rounded-xl p-6 md:p-8">
          <h2 className="text-2xl font-light mb-3">
            Request Tracking Details
          </h2>

          <p className="text-sm text-gray-500 mb-7">
            Use the reference and tracking token provided when
            you submitted your medicine request.
          </p>

          <form onSubmit={handleTrack} className="space-y-5">

            <div>
              <label
                htmlFor="requestReference"
                className="block text-sm font-semibold mb-2"
              >
                Request Reference
              </label>

              <input
                id="requestReference"
                type="text"
                required
                value={requestReference}
                onChange={(e) =>
                  setRequestReference(e.target.value)
                }
                placeholder="Enter your request reference"
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="trackingToken"
                className="block text-sm font-semibold mb-2"
              >
                Private Tracking Token
              </label>

              <input
                id="trackingToken"
                type="password"
                required
                value={trackingToken}
                onChange={(e) =>
                  setTrackingToken(e.target.value)
                }
                placeholder="Enter your tracking token"
                className={inputClass}
                autoComplete="off"
              />
            </div>

            <p className="text-xs text-gray-500">
              Your tracking token is private. It is sent securely
              in the request body and is not saved in browser storage.
            </p>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#006747] hover:bg-[#005338] disabled:opacity-50 text-white rounded-md px-5 py-3 text-sm font-semibold"
            >
              {loading ? 'Checking Request...' : 'Track Request'}
            </button>
          </form>

          {error && (
            <div
              role="alert"
              className="mt-5 p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-700"
            >
              {error}
            </div>
          )}
        </section>

        {/* Tracking Result */}
        {result && (
          <section className="mt-10 space-y-7">

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-widest text-emerald-700 font-bold">
                  Tracking Result
                </p>

                <h2 className="text-2xl font-light mt-2">
                  Request Details
                </h2>
              </div>

              <span className="inline-block px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 text-sm font-semibold">
                {statusLabels[result.requestStatus] ||
                  result.requestStatus}
              </span>
            </div>

            {/* Medicine Information */}
            <div className="border border-gray-200 rounded-xl p-6">
              <h3 className="font-semibold text-lg mb-5">
                Medicine Information
              </h3>

              <div className="grid sm:grid-cols-2 gap-5">
                <div>
                  <p className="text-xs text-gray-400 uppercase">
                    Medicine
                  </p>
                  <p className="mt-1 font-medium">
                    {result.medicineName}
                  </p>
                </div>

                {result.preferredBrandTradeName && (
                  <div>
                    <p className="text-xs text-gray-400 uppercase">
                      Preferred Brand
                    </p>
                    <p className="mt-1">
                      {result.preferredBrandTradeName}
                    </p>
                  </div>
                )}

                {result.strength && (
                  <div>
                    <p className="text-xs text-gray-400 uppercase">
                      Strength
                    </p>
                    <p className="mt-1">{result.strength}</p>
                  </div>
                )}

                {result.dosageForm && (
                  <div>
                    <p className="text-xs text-gray-400 uppercase">
                      Dosage Form
                    </p>
                    <p className="mt-1">{result.dosageForm}</p>
                  </div>
                )}

                {result.preferredTownArea && (
                  <div>
                    <p className="text-xs text-gray-400 uppercase">
                      Preferred Area
                    </p>
                    <p className="mt-1">
                      {result.preferredTownArea}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Request Information */}
            <div className="border border-gray-200 rounded-xl p-6">
              <h3 className="font-semibold text-lg mb-5">
                Request Information
              </h3>

              <div className="space-y-4">
                <div>
                  <p className="text-xs text-gray-400 uppercase">
                    Request Reference
                  </p>
                  <p className="mt-1 text-sm break-all">
                    {result.requestReference}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-gray-400 uppercase">
                    Submitted At
                  </p>
                  <p className="mt-1 text-sm">
                    {formatDate(result.submittedAt)}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-gray-400 uppercase">
                    Last Updated
                  </p>
                  <p className="mt-1 text-sm">
                    {formatDate(result.updatedAt)}
                  </p>
                </div>
              </div>
            </div>

            {/* Pharmacy Responses */}
            <div className="border border-gray-200 rounded-xl p-6">
              <h3 className="font-semibold text-lg mb-2">
                Pharmacy Responses
              </h3>

              <p className="text-sm text-gray-500 mb-6">
                Responses received from participating pharmacies.
              </p>

              {result.pharmacyResponses?.length > 0 ? (
                <div className="space-y-4">
                  {result.pharmacyResponses.map(
                    (pharmacy, index) => (
                      <div
                        key={`${pharmacy.pharmacyName}-${index}`}
                        className="bg-[#f6f8f7] rounded-lg p-5"
                      >
                        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
                          <div>
                            <h4 className="font-semibold">
                              {pharmacy.pharmacyName}
                            </h4>

                            <p className="text-xs text-gray-500 mt-2">
                              Responded: {formatDate(pharmacy.respondedAt)}
                            </p>
                          </div>

                          <span
                            className={`px-3 py-1 rounded-full text-xs font-semibold w-fit ${
                              responseColors[pharmacy.responseStatus] ||
                              'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {responseLabels[pharmacy.responseStatus] ||
                              pharmacy.responseStatus}
                          </span>
                        </div>

                        {pharmacy.responseMessage && (
                          <div className="mt-4 border-t border-gray-200 pt-3">
                            <p className="text-xs uppercase text-gray-400 font-semibold">
                              Pharmacy Message
                            </p>

                            <p className="text-sm text-gray-700 mt-2">
                              {pharmacy.responseMessage}
                            </p>
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="bg-[#f6f8f7] rounded-lg p-6 text-center">
                  <p className="font-medium text-gray-700">
                    No pharmacy responses yet.
                  </p>

                  <p className="text-sm text-gray-500 mt-2">
                    Your request has been recorded. Please check
                    again later for updates.
                  </p>
                </div>
              )}
            </div>

          </section>
        )}
      </main>
    </div>
  );
};

export default TrackRequest;
