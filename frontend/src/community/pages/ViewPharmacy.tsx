import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiUrl } from '../../shared/api';

type Pharmacy = {
  id: string;
  pharmacyName: string;
  address: string;
  city: string;
  district: string;
  latitude?: number;
  longitude?: number;
  description?: string;
  openingHours?: unknown[];
};

type PharmacyMedicine = {
  id: string;
  medicineName: string;
  genericName: string;
  brandTradeName: string;
  strength: string;
  dosageForm: string;
  prescriptionRequired: boolean;
  availabilityStatus: 'AVAILABLE' | 'LOW_AVAILABILITY' | 'OUT_OF_STOCK';
  lastUpdatedAt: string;
  publicDescription: string;
};

const ViewPharmacy: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  const [pharmacy, setPharmacy] = useState<Pharmacy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [medicines, setMedicines] = useState<PharmacyMedicine[]>([]);
  const [medicinesLoading, setMedicinesLoading] = useState(true);
  const [medicinesError, setMedicinesError] = useState('');

  useEffect(() => {
    let cancelled = false;

    const loadPharmacy = async () => {
      if (!id) {
        setError('Invalid pharmacy ID.');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError('');

        const response = await fetch(
          apiUrl(`/api/v1/public/pharmacies/${encodeURIComponent(id)}`)
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || 'Unable to retrieve pharmacy details.'
          );
        }

        if (!cancelled) {
          setPharmacy(result.data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Something went wrong while loading pharmacy details.'
          );
          setPharmacy(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadPharmacy();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;

    const loadMedicines = async () => {
      if (!id) {
        setMedicinesLoading(false);
        return;
      }

      try {
        setMedicinesLoading(true);
        setMedicinesError('');

        const params = new URLSearchParams();

        if (search.trim().length >= 2) {
          params.set('q', search.trim());
        }

        const queryString = params.toString();
        const endpoint =
          `/api/v1/public/pharmacies/${encodeURIComponent(id)}/medicines` +
          (queryString ? `?${queryString}` : '');

        const response = await fetch(apiUrl(endpoint));
        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || 'Unable to retrieve pharmacy medicines.'
          );
        }

        if (!cancelled) {
          setMedicines(result.data || []);
        }
      } catch (err) {
        if (!cancelled) {
          setMedicines([]);
          setMedicinesError(
            err instanceof Error
              ? err.message
              : 'Unable to load medicine availability.'
          );
        }
      } finally {
        if (!cancelled) {
          setMedicinesLoading(false);
        }
      }
    };

    const timeout = window.setTimeout(loadMedicines, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [id, search]);

  if (loading) {
    return (
      <section className="max-w-5xl mx-auto px-6 py-24 text-center">
        <p className="text-gray-500">Loading pharmacy details...</p>
      </section>
    );
  }

  if (error || !pharmacy) {
    return (
      <section className="max-w-5xl mx-auto px-6 py-24 text-center">
        <h1 className="text-3xl text-[#103f35]">Pharmacy Not Found</h1>

        <p className="text-gray-500 mt-4">
          {error || 'The pharmacy you are looking for could not be found.'}
        </p>

        <Link
          to="/pharmacies"
          className="inline-block mt-6 text-emerald-700 underline"
        >
          Back to Pharmacies
        </Link>
      </section>
    );
  }

  const location = [
    pharmacy.city,
    pharmacy.district,
    'Sri Lanka',
  ].filter(Boolean).join(', ');

  const filteredHours = (pharmacy.openingHours || []).filter(
    (hour): hour is string => typeof hour === 'string'
  );

  const availabilityLabel = (status: PharmacyMedicine['availabilityStatus']) => {
    switch (status) {
      case 'AVAILABLE':
        return 'Available';
      case 'LOW_AVAILABILITY':
        return 'Low Availability';
      case 'OUT_OF_STOCK':
        return 'Out of Stock';
      default:
        return 'Availability Unknown';
    }
  };

  const availabilityStyle = (status: PharmacyMedicine['availabilityStatus']) => {
    switch (status) {
      case 'AVAILABLE':
        return 'bg-green-100 text-green-800';
      case 'LOW_AVAILABILITY':
        return 'bg-amber-100 text-amber-800';
      case 'OUT_OF_STOCK':
        return 'bg-red-100 text-red-800';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  return (
    <div className="bg-white text-[#103f35]">

      {/* Pharmacy Information */}
      <section className="bg-[#f1f8f3] py-12">
        <div className="max-w-6xl mx-auto px-6 grid md:grid-cols-2 gap-12">

          <div>
            <p className="uppercase tracking-widest text-sm font-bold text-emerald-700 mb-4">
              Participating Pharmacy
            </p>

            <h1 className="text-4xl font-light">
              {pharmacy.pharmacyName}
            </h1>

            <p className="text-gray-500 text-sm mt-4">
              {pharmacy.address}
            </p>

            {pharmacy.description && (
              <p className="text-gray-600 text-sm mt-4 leading-relaxed">
                {pharmacy.description}
              </p>
            )}

            <div className="flex flex-wrap gap-3 mt-7">
              {typeof pharmacy.latitude === 'number' &&
                typeof pharmacy.longitude === 'number' && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${pharmacy.latitude},${pharmacy.longitude}&travelmode=driving`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="border border-emerald-600 text-emerald-800 px-6 py-3 rounded-md text-sm font-semibold hover:bg-emerald-50"
                  >
                    Get Directions
                  </a>
                )}
            </div>
          </div>

          <div className="max-w-sm w-full md:ml-auto">

            <div className="border-b border-emerald-200 py-3">
              <p className="text-xs uppercase text-gray-500 font-semibold">
                Address
              </p>
              <p className="text-gray-800 mt-1">{pharmacy.address}</p>
            </div>

            <div className="border-b border-emerald-200 py-3">
              <p className="text-xs uppercase text-gray-500 font-semibold">
                Opening Hours
              </p>

              {filteredHours.length > 0 ? (
                filteredHours.map((hour, index) => (
                  <p key={index} className="text-gray-800 mt-1">
                    {hour}
                  </p>
                ))
              ) : (
                <p className="text-gray-500 mt-1 text-sm">
                  Opening hours not available.
                </p>
              )}
            </div>

            <div className="border-b border-emerald-200 py-3">
              <p className="text-xs uppercase text-gray-500 font-semibold">
                Location
              </p>
              <p className="text-gray-800 mt-1">{location}</p>
            </div>

          </div>
        </div>
      </section>

      {/* Public Medicine Catalogue */}
      <section className="max-w-6xl mx-auto px-6 py-14">

        <p className="uppercase tracking-widest text-xs font-bold text-emerald-700">
          Public Catalogue
        </p>

        <div className="flex flex-col md:flex-row justify-between md:items-end gap-5 mt-2">
          <div>
            <h2 className="text-3xl font-light">
              Available Medicines
            </h2>

            <p className="text-gray-500 mt-2">
              Browse medicines publicly listed by this pharmacy and check their availability.
            </p>
          </div>

          <Link
            to="/find-medicines"
            className="text-emerald-800 font-semibold text-sm"
          >
            Browse all medicines &rsaquo;
          </Link>
        </div>

        {/* Medicine Search */}
        <div className="max-w-4xl mx-auto mt-12 border border-gray-200 rounded-md px-5 py-3 flex items-center gap-4">
          <span className="text-emerald-700" aria-hidden="true">
            &#9906;
          </span>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search medicines at ${pharmacy.pharmacyName}`}
            aria-label="Search pharmacy medicines"
            className="w-full outline-none text-sm text-gray-700"
          />
        </div>

        {/* Medicine Results */}
        <div className="max-w-5xl mx-auto mt-10">

          {medicinesLoading ? (
            <div className="text-center py-12 text-gray-500">
              Loading medicines...
            </div>
          ) : medicinesError ? (
            <div className="text-center py-12">
              <p className="text-red-600">{medicinesError}</p>
              <button
                type="button"
                onClick={() => setSearch(current => `${current} `)}
                className="mt-4 text-emerald-700 underline text-sm"
              >
                Try again
              </button>
            </div>
          ) : medicines.length === 0 ? (
            <div className="text-center py-12 text-gray-500 border-t border-emerald-200">
              <p>
                {search.trim().length >= 2
                  ? 'No matching medicines found.'
                  : 'No publicly listed medicines are currently available at this pharmacy.'}
              </p>
              <p className="text-xs mt-2">
                Please check again later or contact the pharmacy.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-5">
              {medicines.map((medicine) => (
                <article
                  key={medicine.id}
                  className="border border-gray-200 rounded-lg p-6 hover:shadow-sm transition-shadow"
                >
                  <div className="flex justify-between items-start gap-3">
                    <div>
                      <h3 className="font-semibold text-lg text-[#103f35]">
                        {medicine.medicineName}
                      </h3>

                      {medicine.genericName && (
                        <p className="text-sm text-gray-500 mt-1">
                          {medicine.genericName}
                        </p>
                      )}
                    </div>

                    <span className={`text-xs font-semibold px-3 py-1 rounded-full whitespace-nowrap ${availabilityStyle(medicine.availabilityStatus)}`}>
                      {availabilityLabel(medicine.availabilityStatus)}
                    </span>
                  </div>

                  {(medicine.brandTradeName || medicine.strength || medicine.dosageForm) && (
                    <p className="text-sm text-gray-600 mt-4">
                      {[medicine.brandTradeName, medicine.strength, medicine.dosageForm]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                  )}

                  {medicine.publicDescription && (
                    <p className="text-sm text-gray-600 mt-3">
                      {medicine.publicDescription}
                    </p>
                  )}

                  {medicine.prescriptionRequired && (
                    <p className="text-xs text-amber-700 mt-3">
                      Prescription required
                    </p>
                  )}

                  <p className="text-xs text-gray-400 mt-4">
                    Updated: {new Date(medicine.lastUpdatedAt).toLocaleString()}
                  </p>
                </article>
              ))}
            </div>
          )}

        </div>

        <p className="max-w-5xl mx-auto text-xs text-gray-500 mt-8">
          Availability information may change. Please confirm directly with the pharmacy before visiting. Exact stock quantities are not displayed publicly.
        </p>

      </section>
    </div>
  );
};

export default ViewPharmacy;