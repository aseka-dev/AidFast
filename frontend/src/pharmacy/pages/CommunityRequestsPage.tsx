import { useCallback, useEffect, useState } from "react";
import { API_BASE, authenticatedFetch } from "../../shared/api";
import useAuth from "../../shared/context/useAuth";

type ResponseStatus =
  | "AVAILABLE"
  | "LOW_AVAILABILITY"
  | "OUT_OF_STOCK"
  | "UNABLE_TO_CONFIRM";

interface CommunityRequest {
  requestId: string;
  medicineName: string;
  preferredBrandTradeName?: string | null;
  strength?: string | null;
  dosageForm?: string | null;
  additionalDetails?: string | null;
  contactPreference?: string | null;
  phone?: string | null;
  requestStatus: string;
  deliveryStatus: string;
  contactStatus: string;
  respondedAt?: string | null;
  submittedAt: string;
  hasResponded?: boolean;
  pharmacyResponse?: ResponseStatus;
}

interface RequestsResult {
  success: boolean;
  count?: number;
  requests?: CommunityRequest[];
  message?: string;
}

const RESPONSE_OPTIONS: { value: ResponseStatus; label: string }[] = [
  { value: "AVAILABLE", label: "Available" },
  { value: "LOW_AVAILABILITY", label: "Low availability" },
  { value: "OUT_OF_STOCK", label: "Out of stock" },
  { value: "UNABLE_TO_CONFIRM", label: "Unable to confirm" },
];

export default function CommunityRequestsPage() {
  const { token, currentPharmacy, hasPermission } = useAuth();
  const pharmacyId = currentPharmacy?.pharmacyId;
  const canRespond = hasPermission("requests:respond");

  const [requests, setRequests] = useState<CommunityRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [responseStatus, setResponseStatus] = useState<
    Record<string, ResponseStatus>
  >({});
  const [responseMessage, setResponseMessage] = useState<
    Record<string, string>
  >({});

  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const loadRequests = useCallback(
    async (signal?: AbortSignal) => {
      if (!pharmacyId || !token) {
        setRequests([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const response = await authenticatedFetch(
          `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}/community-requests`,
          { signal },
          token,
        );

        const result = (await response.json()) as RequestsResult;

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || "Unable to load community requests.",
          );
        }

        setRequests(result.requests || []);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load community requests.",
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [pharmacyId, token],
  );

  useEffect(() => {
    const controller = new AbortController();

    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return loadRequests(controller.signal);
      }
    });

    return () => controller.abort();
  }, [loadRequests]);

  const submitResponse = async (requestId: string) => {
    if (!pharmacyId || !token || !canRespond) return;

    setSubmittingId(requestId);
    setError("");
    setSuccess("");

    try {
      const response = await authenticatedFetch(
        `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}/community-requests/${encodeURIComponent(requestId)}/responses`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            responseStatus: responseStatus[requestId] || "AVAILABLE",
            responseMessage: responseMessage[requestId]?.trim() || undefined,
          }),
        },
        token,
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || "Unable to submit pharmacy response.",
        );
      }

      await loadRequests();
      setSuccess("Your response has been submitted successfully.");
      setResponseMessage((previous) => ({ ...previous, [requestId]: "" }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to submit response.",
      );
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5 p-6 text-[#14291d]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Community Medicine Requests</h1>
          <p className="mt-1 text-sm text-[#6b7a70]">
            Review medicine availability requests and respond to community
            members.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadRequests()}
          disabled={loading}
          className="rounded-xl border border-[#dce5de] bg-white px-5 py-3 text-sm font-semibold hover:bg-[#f5f8f5] disabled:opacity-50"
        >
          {loading ? "Refreshing..." : "Refresh Requests"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700"
        >
          {success}
        </div>
      )}

      {!canRespond && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          You can view community requests, but you do not have permission to
          respond.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#e2e8e3] bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-[#6b7a70]">Total Requests</p>
          <p className="mt-2 text-3xl font-bold">{requests.length}</p>
        </div>
        <div className="rounded-xl border border-[#e2e8e3] bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-[#6b7a70]">
            Awaiting Your Response
          </p>
          <p className="mt-2 text-3xl font-bold">
            {requests.filter((request) => !request.respondedAt && !request.hasResponded).length}
          </p>
        </div>
        <div className="rounded-xl border border-[#e2e8e3] bg-white p-5 shadow-sm">
          <p className="text-xs font-medium text-[#6b7a70]">
            Responded Requests
          </p>
          <p className="mt-2 text-3xl font-bold">
            {requests.filter((request) => !!request.respondedAt || !!request.hasResponded).length}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-[#e2e8e3] bg-white p-10 text-center text-sm text-[#6b7a70]">
          Loading community requests...
        </div>
      ) : requests.length === 0 ? (
        <div className="rounded-xl border border-[#e2e8e3] bg-white p-10 text-center">
          <h2 className="text-lg font-semibold">No Community Requests</h2>
          <p className="mt-2 text-sm text-[#6b7a70]">
            There are currently no medicine availability requests routed to this
            pharmacy.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {requests.map((request) => {
            const responded = !!request.respondedAt || !!request.hasResponded;

            return (
              <article
                key={request.requestId}
                className="rounded-2xl border border-[#e2e8e3] bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold">
                      {request.medicineName}
                    </h2>
                    <p className="mt-1 text-xs text-[#6b7a70]">
                      Submitted:{" "}
                      {request.submittedAt
                        ? new Date(request.submittedAt).toLocaleString()
                        : "Date unavailable"}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#e1f0f6] px-3 py-1 text-xs font-semibold text-[#2b6a86]">
                    {request.deliveryStatus.replace(/_/g, " ")}
                  </span>
                </div>

                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <p className="text-xs text-[#6b7a70]">
                      Preferred Brand / Trade Name
                    </p>
                    <p className="mt-1 text-sm font-medium">
                      {request.preferredBrandTradeName || "Not specified"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#6b7a70]">Strength</p>
                    <p className="mt-1 text-sm font-medium">
                      {request.strength || "Not specified"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#6b7a70]">Dosage Form</p>
                    <p className="mt-1 text-sm font-medium">
                      {request.dosageForm || "Not specified"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#6b7a70]">Request Status</p>
                    <p className="mt-1 text-sm font-medium">
                      {request.requestStatus.replace(/_/g, " ")}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#6b7a70]">Contact Preference</p>
                    <p className="mt-1 text-sm font-medium">
                      {request.contactPreference || "Not specified"}
                    </p>
                  </div>
                  {request.phone && (
                    <div>
                      <p className="text-xs text-[#6b7a70]">Contact Number</p>
                      <p className="mt-1 text-sm font-medium">
                        {request.phone}
                      </p>
                    </div>
                  )}
                </div>

                {request.additionalDetails && (
                  <div className="mt-4 rounded-lg bg-[#f5f8f5] p-3">
                    <p className="text-xs font-semibold text-[#6b7a70]">
                      Additional Details
                    </p>
                    <p className="mt-1 text-sm">{request.additionalDetails}</p>
                  </div>
                )}

                <div className="mt-5 border-t border-[#e2e8e3] pt-5">
                  {responded ? (
                    <p className="rounded-lg bg-green-50 p-3 text-sm font-medium text-green-700">
                      Response submitted successfully.
                    </p>
                  ) : !canRespond ? (
                    <p className="text-sm text-[#6b7a70]">
                      Response permission is required.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-3">
                      <h3 className="text-sm font-bold">
                        Submit Availability Response
                      </h3>

                      <label className="flex flex-col gap-2 text-sm font-medium">
                        Availability Status
                        <select
                          value={
                            responseStatus[request.requestId] || "AVAILABLE"
                          }
                          onChange={(e) =>
                            setResponseStatus((previous) => ({
                              ...previous,
                              [request.requestId]: e.target
                                .value as ResponseStatus,
                            }))
                          }
                          className="rounded-lg border border-[#dce5de] bg-white px-3 py-3 text-sm outline-none focus:border-[#17794a]"
                        >
                          {RESPONSE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-2 text-sm font-medium">
                        Response Message (Optional)
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={responseMessage[request.requestId] || ""}
                          onChange={(e) =>
                            setResponseMessage((previous) => ({
                              ...previous,
                              [request.requestId]: e.target.value,
                            }))
                          }
                          placeholder="Enter additional availability information..."
                          className="resize-y rounded-lg border border-[#dce5de] px-3 py-3 text-sm outline-none focus:border-[#17794a]"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => void submitResponse(request.requestId)}
                        disabled={submittingId === request.requestId}
                        className="self-start rounded-xl bg-[#17794a] px-6 py-3 text-sm font-semibold text-white hover:bg-[#0f5c35] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submittingId === request.requestId
                          ? "Submitting..."
                          : "Submit Response"}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
