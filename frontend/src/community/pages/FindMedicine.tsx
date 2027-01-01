
import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiUrl } from '../../shared/api';

type Medicine = {
  id: string;
  medicineName: string;
  genericName: string;
  brandTradeName: string;
  strength: string;
  dosageForm: string;
  prescriptionRequired: boolean;
};

const FindMedicine: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const query = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(query);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setSearchInput(query);

    if (!query.trim()) {
      setMedicines([]);
      setError('');
      setLoading(false);
      return;
    }

    if (query.trim().length < 2) {
      setMedicines([]);
      setError('Enter at least two characters to search.');
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadMedicines = async () => {
      setLoading(true);
      setError('');

      try {
        const response = await fetch(
          apiUrl(`/api/v1/public/medicines?q=${encodeURIComponent(query.trim())}`),
          { signal: controller.signal },
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || 'Unable to retrieve medicines.',
          );
        }

        setMedicines(result.data || []);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }

        setMedicines([]);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to retrieve medicines.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    loadMedicines();

    return () => controller.abort();
  }, [query]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();

    const trimmed = searchInput.trim();

    if (trimmed.length < 2) {
      setSearchParams({});
      setMedicines([]);
      setError(
        trimmed.length === 0
          ? ''
          : 'Enter at least two characters to search.',
      );
      return;
    }

    setSearchParams({ q: trimmed });
  };

  const clearSearch = () => {
    setSearchInput('');
    setSearchParams({});
    setMedicines([]);
    setError('');
  };

  return (
    <div className="bg-white text-[#103f35]">

      {/* Page Heading */}
      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700 mb-3">
            Medicine Catalogue
          </p>

          <h1 className="text-4xl font-light">
            Find Medicines
          </h1>

          <p className="text-gray-500 mt-4 max-w-lg">
            Search for medicines and check their availability
            across pharmacies participating in AidFast.
          </p>
        </div>
      </section>

      <section className="max-w-5xl mx-auto px-6 py-12">

        {/* Medicine Search */}
        <form
          onSubmit={handleSearch}
          className="flex flex-col sm:flex-row gap-3 p-3 bg-white border border-gray-200 rounded-lg shadow-lg"
        >
          <div className="flex-1 flex items-center gap-3 px-3">
            <span className="text-emerald-700" aria-hidden="true">
              &#128269;
            </span>

            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Enter medicine name, generic name, or brand name"
              aria-label="Search medicines"
              className="w-full py-2 text-sm text-gray-700 outline-none"
            />
          </div>

          <button
            type="submit"
            className="bg-[#006747] hover:bg-[#005338] text-white px-6 py-3 rounded-md font-semibold"
          >
            Search
          </button>
        </form>

        <div className="flex justify-end mt-4">
          <button
            type="button"
            onClick={clearSearch}
            className="text-emerald-700 underline text-sm font-semibold"
          >
            Clear Search
          </button>
        </div>

        {/* Medicine Results */}
        <div className="mt-12">
          <h2 className="text-2xl font-light">
            Search Results
          </h2>

          <p className="text-gray-500 text-sm mt-1">
            {loading
              ? 'Searching medicines...'
              : `${medicines.length} medicines found`}
          </p>

          <div className="mt-5 border-t border-emerald-200">

            {loading ? (
              <div className="py-12 text-center text-gray-500">
                Loading medicines...
              </div>
            ) : error ? (
              <div
                className="py-12 text-center text-red-600"
                role="alert"
              >
                {error}
              </div>
            ) : !query.trim() ? (
              <div className="py-12 text-center">
                <p className="text-gray-600">
                  Enter a medicine name, generic name, or brand name
                  to begin searching.
                </p>
              </div>
            ) : medicines.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-gray-600">
                  No medicines found matching your search.
                </p>

                <Link
                  to="/request-medicine"
                  className="inline-block mt-4 text-emerald-700 font-semibold underline"
                >
                  Request a Medicine
                </Link>
              </div>
            ) : (
              medicines.map((medicine) => (
                <div
                  key={medicine.id}
                  className="border-b border-emerald-200 py-6"
                >
                  <div className="grid md:grid-cols-3 gap-6">

                    <div className="md:col-span-2">
                      <p className="uppercase text-xs tracking-wider font-bold text-emerald-700">
                        {medicine.strength || 'Medicine'}
                      </p>

                      <h3 className="text-lg mt-1">
                        {medicine.medicineName}
                      </h3>

                      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-xs text-gray-500">
                        <p>
                          <strong>Generic Name:</strong>{' '}
                          {medicine.genericName || 'Not specified'}
                        </p>

                        <p>
                          <strong>Brand / Trade Name:</strong>{' '}
                          {medicine.brandTradeName || 'Not specified'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="uppercase text-xs font-semibold text-gray-400">
                          Dosage Form
                        </p>

                        <p className="text-sm mt-1 text-gray-700">
                          {medicine.dosageForm || 'Not specified'}
                        </p>
                      </div>

                      <div>
                        <p className="uppercase text-xs font-semibold text-gray-400">
                          Prescription
                        </p>

                        <p className="text-sm mt-1 text-gray-700">
                          {medicine.prescriptionRequired
                            ? 'Required'
                            : 'Not Required'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end mt-5">
                    <Link
                      to={`/medicines/${medicine.id}/availability`}
                      className="text-center border border-emerald-600 text-emerald-800 rounded px-6 py-2 text-sm font-semibold hover:bg-emerald-50"
                    >
                      View Availability
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Availability Reminder */}
        <div className="mt-8 bg-[#f1f8f3] border-l-2 border-emerald-700 px-5 py-5">
          <p className="font-semibold text-sm">
            Please confirm before visiting.
          </p>

          <p className="text-gray-500 text-xs mt-2">
            Availability is based on information maintained by participating
            pharmacies and may change. Exact stock quantities are not shown.
          </p>
        </div>

      </section>
    </div>
  );
};

export default FindMedicine;


