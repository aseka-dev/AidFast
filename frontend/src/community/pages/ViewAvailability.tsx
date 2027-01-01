
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiUrl } from '../../shared/api';

type Availability = {
  medicineId: string;
  pharmacyId: string;
  availabilityStatus: 'AVAILABLE' | 'LOW_AVAILABILITY' | 'OUT_OF_STOCK';
  lastUpdatedAt: string;
};

type Pharmacy = {
  id: string;
  pharmacyName: string;
  address: string;
  city: string;
  district: string;
};

type AvailabilityRecord = Availability & {
  pharmacy?: Pharmacy;
};

const ViewAvailability: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  const [records, setRecords] = useState<AvailabilityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    const loadAvailability = async () => {
      if (!id) {
        setError('Invalid medicine ID.');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError('');

        const [availabilityResponse, pharmacyResponse] = await Promise.all([
          fetch(
            apiUrl(
              `/api/v1/public/medicines/${encodeURIComponent(id)}/availability`
            ),
            { signal: controller.signal }
          ),
          fetch(
            apiUrl('/api/v1/public/pharmacies'),
            { signal: controller.signal }
          ),
        ]);

        const availabilityResult = await availabilityResponse.json();
        const pharmacyResult = await pharmacyResponse.json();

        if (
          !availabilityResponse.ok ||
          !availabilityResult.success
        ) {
          throw new Error(
            availabilityResult.message ||
            'Unable to retrieve medicine availability.'
          );
        }

        if (!pharmacyResponse.ok || !pharmacyResult.success) {
          throw new Error(
            pharmacyResult.message ||
            'Unable to retrieve public pharmacy details.'
          );
        }

        const pharmacies: Pharmacy[] = pharmacyResult.data || [];

        const pharmacyMap = new Map(
          pharmacies.map((pharmacy) => [pharmacy.id, pharmacy])
        );

        const matchedRecords: AvailabilityRecord[] = (
          availabilityResult.data || []
        )
          .map((record: Availability) => ({
            ...record,
            pharmacy: pharmacyMap.get(record.pharmacyId),
          }))
          .filter((record: AvailabilityRecord) => Boolean(record.pharmacy));

        if (!controller.signal.aborted) {
          setRecords(matchedRecords);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }

        if (!controller.signal.aborted) {
          setRecords([]);
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to retrieve availability information.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    loadAvailability();

    return () => controller.abort();
  }, [id]);

  const getStatusStyle = (status: Availability['availabilityStatus']) => {
    switch (status) {
      case 'AVAILABLE':
        return 'bg-green-100 text-green-800';

      case 'LOW_AVAILABILITY':
        return 'bg-yellow-100 text-yellow-800';

      case 'OUT_OF_STOCK':
        return 'bg-red-100 text-red-800';

      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  const getStatusLabel = (status: Availability['availabilityStatus']) => {
    switch (status) {
      case 'AVAILABLE':
        return 'Available';

      case 'LOW_AVAILABILITY':
        return 'Low Availability';

      case 'OUT_OF_STOCK':
        return 'Out of Stock';

      default:
        return 'Unknown';
    }
  };

  return (
    <div className="bg-white text-[#103f35] min-h-screen">

      <section className="bg-[#f1f8f3] py-14">
        <div className="max-w-6xl mx-auto px-6">

          <Link
            to="/find-medicines"
            className="text-emerald-700 text-sm font-semibold"
          >
            &larr; Back to Find Medicines
          </Link>

          <p className="text-xs font-bold uppercase tracking-widest text-emerald-700 mt-8">
            Public Medicine Catalogue
          </p>

          <h1 className="text-4xl font-light mt-3">
            Medicine Availability
          </h1>

          <p className="text-gray-500 mt-4 max-w-xl">
            Check the publicly reported availability of this medicine
            at participating AidFast pharmacies.
          </p>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 py-12">

        <h2 className="text-2xl font-light">
          Participating Pharmacies
        </h2>

        <p className="text-gray-500 text-sm mt-2">
          Availability information is provided by participating pharmacies.
        </p>

        {loading ? (
          <div className="py-16 text-center text-gray-500">
            Loading availability information...
          </div>
        ) : error ? (
          <div
            className="py-12 text-center text-red-600"
            role="alert"
          >
            {error}
          </div>
        ) : records.length === 0 ? (
          <div className="mt-8 bg-[#f1f8f3] rounded-lg px-6 py-12 text-center">
            <h3 className="text-lg">
              No Public Availability Information
            </h3>

            <p className="text-gray-500 text-sm mt-3">
              No participating pharmacy currently has publicly
              available information for this medicine.
            </p>

            <Link
              to="/request-medicine"
              className="inline-block mt-6 bg-[#006747] text-white px-6 py-3 rounded-md text-sm font-semibold"
            >
              Request This Medicine
            </Link>
          </div>
        ) : (
          <div className="mt-8 border-t border-emerald-200">

            {records.map((record) => {
              const pharmacy = record.pharmacy!;

              const location = [
                pharmacy.city,
                pharmacy.district,
              ].filter(Boolean).join(', ');

              return (
                <article
                  key={`${record.pharmacyId}-${record.medicineId}`}
                  className="border-b border-emerald-200 py-7"
                >
                  <div className="flex flex-col md:flex-row md:justify-between gap-5">

                    <div>
                      <h3 className="text-xl">
                        {pharmacy.pharmacyName}
                      </h3>

                      <p className="text-sm text-gray-500 mt-2">
                        {pharmacy.address || 'Address not available'}
                      </p>

                      {location && (
                        <p className="text-sm text-gray-500 mt-1">
                          {location}
                        </p>
                      )}

                      <Link
                        to={`/pharmacies/${pharmacy.id}`}
                        className="inline-block mt-4 text-emerald-700 text-sm font-semibold underline"
                      >
                        View Pharmacy Details
                      </Link>
                    </div>

                    <div className="md:text-right">
                      <span
                        className={`inline-block px-4 py-2 rounded-full text-sm font-semibold ${getStatusStyle(record.availabilityStatus)}`}
                      >
                        {getStatusLabel(record.availabilityStatus)}
                      </span>

                      <p className="text-xs text-gray-500 mt-4">
                        Last updated
                      </p>

                      <p className="text-sm text-gray-700 mt-1">
                        {new Date(record.lastUpdatedAt).toLocaleString()}
                      </p>
                    </div>

                  </div>
                </article>
              );
            })}

          </div>
        )}

        <div className="mt-10 bg-[#f1f8f3] border-l-2 border-emerald-700 px-5 py-5">
          <p className="font-semibold text-sm">
            Important Availability Notice
          </p>

          <p className="text-gray-500 text-xs mt-2 leading-relaxed">
            Availability information may change. AidFast does not display
            exact pharmacy stock quantities. Please contact or visit the
            pharmacy to confirm availability before travelling.
          </p>
        </div>

      </section>
    </div>
  );
};

export default ViewAvailability;
