import React, { useEffect, useState } from "react";

type Destination = "nearby" | "specific";
type ResponseMethod = "Phone Call" | "Reference Only";
type PublicPharmacy = {
  id: string;
  pharmacyName: string;
  address: string;
  city: string;
  district: string;
};

type RequestForm = {
  medicineName: string;
  brand: string;
  strength: string;
  dosageForm: string;
  details: string;
  area: string;
  destination: Destination;
  pharmacy: string;
  phone: string;
  responseMethod: ResponseMethod;
  consent: boolean;
  acknowledgement: boolean;
};

const initialForm: RequestForm = {
  medicineName: "",
  brand: "",
  strength: "",
  dosageForm: "",
  details: "",
  area: "",
  destination: "nearby",
  pharmacy: "",
  phone: "",
  responseMethod: "Phone Call",
  consent: false,
  acknowledgement: false,
};

const inputClass =
  "w-full border border-gray-200 rounded-md px-4 py-3 text-sm text-gray-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500";

const RequestMedicine: React.FC = () => {
  const [form, setForm] = useState<RequestForm>(initialForm);
  const [showNotice, setShowNotice] = useState(false);
  const [receipt, setReceipt] = useState<{
    requestReference: string;
    trackingToken: string;
    requestStatus: string;
    submittedAt: string;
    message: string;
  } | null>(null);

  const [pharmacies, setPharmacies] = useState<PublicPharmacy[]>([]);
  const [loadingPharmacies, setLoadingPharmacies] = useState(false);
  const [pharmacyError, setPharmacyError] = useState("");

  useEffect(() => {
    if (!form.area) {
      setPharmacies([]);
      setPharmacyError("");
      setLoadingPharmacies(false);
      return;
    }

    const controller = new AbortController();

    const loadPharmacies = async () => {
      setLoadingPharmacies(true);
      setPharmacyError("");
      setPharmacies([]);

      try {
        const baseUrl = import.meta.env.VITE_API_URL || "http://localhost:5000";

        const response = await fetch(
          `${baseUrl}/api/v1/public/pharmacies?area=${encodeURIComponent(form.area)}`,
          { signal: controller.signal },
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.message || "Unable to load pharmacies.");
        }

        setPharmacies(result.data || []);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        setPharmacyError(
          error instanceof Error ? error.message : "Unable to load pharmacies.",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingPharmacies(false);
        }
      }
    };

    loadPharmacies();

    return () => controller.abort();
  }, [form.area]);

  const update = <K extends keyof RequestForm>(
    key: K,
    value: RequestForm[K],
  ) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setShowNotice(false);
  };
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowNotice(false);

    if (form.destination === "specific" && !form.pharmacy) {
      window.alert("Please select a specific pharmacy.");
      return;
    }

    if (!form.acknowledgement) {
      window.alert("Please acknowledge the medicine availability notice.");
      return;
    }

    if (form.responseMethod === "Phone Call") {
      if (!form.phone.trim()) {
        window.alert("Please enter your phone number.");
        return;
      }

      if (!form.consent) {
        window.alert("Please agree to be contacted regarding your request.");
        return;
      }
    }
    const payload = {
      medicineName: form.medicineName.trim(),
      preferredBrandTradeName: form.brand.trim(),
      strength: form.strength.trim(),
      dosageForm: form.dosageForm,
      additionalDetails: form.details.trim(),
      preferredTownArea: form.area,

      requestDestination:
        form.destination === "nearby"
          ? "NEARBY_PARTICIPATING_PHARMACIES"
          : "SPECIFIC_PHARMACY",

      ...(form.destination === "specific"
        ? { selectedPharmacyId: form.pharmacy }
        : {}),

      contactPreference:
        form.responseMethod === "Phone Call" ? "PHONE" : "REFERENCE_ONLY",

      ...(form.responseMethod === "Phone Call"
        ? {
            phone: form.phone.trim(),
            consentAccepted: form.consent,
          }
        : {}),
    };

    try {
      const response = await fetch(
        `${import.meta.env.VITE_API_URL || "http://localhost:5000"}/api/v1/public/medicine-requests`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to submit medicine request");
      }

      setReceipt({
        requestReference: result.data.requestReference,
        trackingToken: result.data.trackingToken,
        requestStatus: result.data.requestStatus,
        submittedAt: result.data.submittedAt,
        message: result.data.message,
      });

      setShowNotice(true);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Unable to submit medicine request",
      );
    }
  };

  const copyToClipboard = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      window.alert("Copied to clipboard successfully.");
    } catch {
      window.alert("Unable to copy. Please copy the value manually.");
    }
  };
  const sectionTitle = (number: string, title: string, description: string) => (
    <div className="flex items-start gap-5 mb-6">
      <div className="w-11 h-11 rounded-full bg-[#dcece2] text-emerald-800 flex items-center justify-center font-bold text-sm shrink-0">
        {number}
      </div>
      <div>
        <h2 className="text-xl font-light text-[#103f35]">{title}</h2>
        <p className="text-sm text-gray-500 mt-1">{description}</p>
      </div>
    </div>
  );

  return (
    <div className="bg-white text-[#103f35]">
      {/* Page Heading */}
      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 mb-3">
            Guest Request Service
          </p>
          <h1 className="text-4xl font-light">Request a Medicine</h1>
          <p className="text-gray-500 mt-4 max-w-lg">
            Can't find the medicine you need? Send a request to participating
            pharmacies. Pharmacy staff may contact you if the medicine is
            available.
          </p>
        </div>
      </section>

      <form
        onSubmit={handleSubmit}
        className="max-w-6xl mx-auto px-6 py-12 grid lg:grid-cols-[1.4fr_1fr] gap-12"
      >
        {/* Left Column */}
        <div className="space-y-12">
          {/* 01 Medicine Information */}
          <section>
            {sectionTitle(
              "01",
              "Medicine Information",
              "Tell participating pharmacies what you are looking for.",
            )}

            <div className="ml-0 sm:ml-16 grid sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="medicineName"
                  className="block text-sm font-semibold mb-2"
                >
                  Medicine Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="medicineName"
                  required
                  value={form.medicineName}
                  onChange={(e) => update("medicineName", e.target.value)}
                  placeholder="e.g. Paracetamol"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="brand"
                  className="block text-sm font-semibold mb-2"
                >
                  Preferred Brand{" "}
                  <span className="text-gray-400 font-normal">Optional</span>
                </label>
                <input
                  id="brand"
                  value={form.brand}
                  onChange={(e) => update("brand", e.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="strength"
                  className="block text-sm font-semibold mb-2"
                >
                  Strength{" "}
                  <span className="text-gray-400 font-normal">Optional</span>
                </label>
                <input
                  id="strength"
                  value={form.strength}
                  onChange={(e) => update("strength", e.target.value)}
                  placeholder="e.g. 500mg"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="dosage"
                  className="block text-sm font-semibold mb-2"
                >
                  Dosage Form
                </label>
                <select
                  id="dosage"
                  value={form.dosageForm}
                  onChange={(e) => update("dosageForm", e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select if known</option>
                  <option>Tablet</option>
                  <option>Capsule</option>
                  <option>Syrup</option>
                  <option>Inhaler</option>
                  <option>Cream</option>
                  <option>Injection</option>
                  <option>Other</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="details"
                  className="block text-sm font-semibold mb-2"
                >
                  Additional Details{" "}
                  <span className="text-gray-400 font-normal">Optional</span>
                </label>
                <textarea
                  id="details"
                  rows={4}
                  value={form.details}
                  onChange={(e) => update("details", e.target.value)}
                  placeholder="Any helpful details for the pharmacy"
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* 02 Preferred Location */}
          <section>
            {sectionTitle(
              "02",
              "Preferred Location",
              "Choose an area manually. GPS sharing is not required.",
            )}

            <div className="ml-0 sm:ml-16">
              <label
                htmlFor="area"
                className="block text-sm font-semibold mb-2"
              >
                Preferred Town / Area <span className="text-red-600">*</span>
              </label>
              <select
                id="area"
                required
                value={form.area}
                onChange={(e) => {
                  setForm((previous) => ({
                    ...previous,
                    area: e.target.value,
                    pharmacy: "",
                  }));
                  setShowNotice(false);
                }}
                className={inputClass}
              >
                <option value="">Select an area</option>
                <option value="Kandana">Kandana</option>
                <option value="Ja-Ela">Ja-Ela</option>
                <option value="Ragama">Ragama</option>
              </select>
            </div>
          </section>

          {/* 03 Request Destination */}
          <section>
            {sectionTitle(
              "03",
              "Request Destination",
              "Requests are sent only to active participating pharmacies.",
            )}

            <div className="ml-0 sm:ml-16 grid sm:grid-cols-2 gap-4">
              <label
                className={`border rounded-md p-4 cursor-pointer ${
                  form.destination === "nearby"
                    ? "border-emerald-600 bg-[#f1f8f3]"
                    : "border-gray-200"
                }`}
              >
                <div className="flex gap-3 items-start">
                  <input
                    type="radio"
                    name="destination"
                    checked={form.destination === "nearby"}
                    onChange={() => update("destination", "nearby")}
                    className="mt-1 accent-emerald-700"
                  />
                  <div>
                    <p className="text-sm font-semibold">
                      Nearby Participating Pharmacies
                    </p>
                    <p className="text-xs text-gray-500 mt-2">
                      Send to eligible pharmacies in the selected area.
                      Recommended.
                    </p>
                  </div>
                </div>
              </label>

              <label
                className={`border rounded-md p-4 cursor-pointer ${
                  form.destination === "specific"
                    ? "border-emerald-600 bg-[#f1f8f3]"
                    : "border-gray-200"
                }`}
              >
                <div className="flex gap-3 items-start">
                  <input
                    type="radio"
                    name="destination"
                    checked={form.destination === "specific"}
                    onChange={() => update("destination", "specific")}
                    className="mt-1 accent-emerald-700"
                  />
                  <div>
                    <p className="text-sm font-semibold">Specific Pharmacy</p>
                    <p className="text-xs text-gray-500 mt-2">
                      Send the request only to one selected pharmacy.
                    </p>
                  </div>
                </div>
              </label>
            </div>

            {form.destination === "specific" && (
              <div className="ml-0 sm:ml-16 mt-5">
                <label
                  htmlFor="pharmacy"
                  className="block text-sm font-semibold mb-2"
                >
                  Select Pharmacy <span className="text-red-600">*</span>
                </label>

                {loadingPharmacies && (
                  <p className="text-sm text-gray-500 mb-2">
                    Loading participating pharmacies...
                  </p>
                )}

                {pharmacyError && (
                  <p role="alert" className="text-sm text-red-600 mb-2">
                    {pharmacyError}
                  </p>
                )}

                {!loadingPharmacies &&
                  !pharmacyError &&
                  form.area &&
                  pharmacies.length === 0 && (
                    <p className="text-sm text-amber-700 mb-2">
                      No approved participating pharmacies are currently
                      available in this area. Please choose another area.
                    </p>
                  )}

                <select
                  id="pharmacy"
                  required
                  value={form.pharmacy}
                  disabled={loadingPharmacies || pharmacies.length === 0}
                  onChange={(e) => update("pharmacy", e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select a pharmacy</option>

                  {pharmacies.map((pharmacy) => (
                    <option key={pharmacy.id} value={pharmacy.id}>
                      {pharmacy.pharmacyName}
                      {pharmacy.city ? ` - ${pharmacy.city}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>

          {/* 04 Contact Details */}
          <section>
            {sectionTitle(
              "04",
              "How Would You Like to Receive Updates?",
              "Your contact details are used only for this request and are never displayed publicly.",
            )}

            <div className="ml-0 sm:ml-16 space-y-5">
              {/* Response Preference */}
              <div className="space-y-3">
                {(["Phone Call", "Reference Only"] as ResponseMethod[]).map(
                  (method) => (
                    <label
                      key={method}
                      className="flex items-center gap-2 text-sm text-gray-700"
                    >
                      <input
                        type="radio"
                        name="responseMethod"
                        checked={form.responseMethod === method}
                        onChange={() => update("responseMethod", method)}
                        className="accent-emerald-700"
                      />
                      {method}
                    </label>
                  ),
                )}
              </div>

              {/* Phone Number */}
              {form.responseMethod === "Phone Call" && (
                <div>
                  <label
                    htmlFor="phone"
                    className="block text-sm font-semibold mb-2"
                  >
                    Phone Number <span className="text-red-600">*</span>
                  </label>

                  <input
                    id="phone"
                    type="tel"
                    required
                    pattern="(?:0[0-9]{9}|\+94[0-9]{9})"
                    title="Enter a Sri Lankan number such as 0771234567 or +94771234567"
                    value={form.phone}
                    onChange={(e) => update("phone", e.target.value)}
                    placeholder="e.g. +94 XX XXX XXXX"
                    className={inputClass}
                  />
                </div>
              )}

              {/* Consent */}
              {form.responseMethod === "Phone Call" && (
                <label className="flex items-start gap-3 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={form.consent}
                    onChange={(e) => update("consent", e.target.checked)}
                    className="mt-1 accent-emerald-700"
                  />
                  I agree to be contacted by participating pharmacies regarding
                  this request.
                </label>
              )}
            </div>
          </section>
        </div>

        {/* Right Column - Request Summary */}
        <div>
          <div className="bg-[#f6f8f7] rounded-xl p-8 lg:sticky lg:top-28">
            <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 text-center">
              Review Request
            </p>

            <h2 className="text-2xl font-light mt-6 mb-7">Request Summary</h2>

            {[
              ["Medicine", form.medicineName || "Not entered"],
              ["Preferred Location", form.area || "Not selected"],
              [
                "Destination",
                form.destination === "nearby"
                  ? "Eligible pharmacies near your selected area"
                  : form.pharmacy || "No pharmacy selected",
              ],
              ["Response Preference", form.responseMethod],
            ].map(([label, value]) => (
              <div key={label} className="border-b border-emerald-200 py-3">
                <p className="uppercase text-xs text-gray-400 font-semibold">
                  {label}
                </p>
                <p className="text-sm text-gray-700 mt-1">{value}</p>
              </div>
            ))}

            <label className="flex gap-3 items-start text-xs text-gray-500 mt-10">
              <input
                type="checkbox"
                checked={form.acknowledgement}
                onChange={(e) => update("acknowledgement", e.target.checked)}
                className="mt-1 accent-emerald-700"
              />
              I understand this request does not guarantee medicine availability
              and pharmacies may not respond immediately.
            </label>

            <button
              type="submit"
              className="w-full bg-[#006747] hover:bg-[#005338] text-white rounded-md px-5 py-3 mt-7 text-sm font-semibold"
            >
              Submit Request
            </button>

            {showNotice && receipt && (
              <div
                role="status"
                className="mt-5 p-5 bg-emerald-50 border border-emerald-200 rounded-md text-sm text-emerald-900"
              >
                <h3 className="text-lg font-bold mb-2">
                  Medicine Request Submitted Successfully!
                </h3>

                <p className="mb-4">{receipt.message}</p>

                <div className="space-y-4">
                  <div>
                    <p className="font-semibold mb-1">Request Reference</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="bg-white border rounded px-3 py-2 break-all">
                        {receipt.requestReference}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          copyToClipboard(receipt.requestReference)
                        }
                        className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded"
                      >
                        Copy Reference
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="font-semibold mb-1">Tracking Token</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="bg-white border rounded px-3 py-2 break-all">
                        {receipt.trackingToken}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(receipt.trackingToken)}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded"
                      >
                        Copy Token
                      </button>
                    </div>
                  </div>

                  <div>
                    <p>
                      <strong>Status:</strong> {receipt.requestStatus}
                    </p>
                    <p>
                      <strong>Submitted:</strong>{" "}
                      {new Date(receipt.submittedAt).toLocaleString()}
                    </p>
                  </div>
                </div>

                <p className="mt-4 font-semibold text-red-700">
                  Important: Save both credentials securely. You will need them
                  to track your request. The tracking token cannot be recovered
                  if lost.
                </p>

                <a
                  href="/track-request"
                  className="inline-block mt-4 bg-[#006747] hover:bg-[#005338] text-white px-5 py-3 rounded-md font-semibold"
                >
                  Track My Request
                </a>
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
};

export default RequestMedicine;
