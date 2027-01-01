
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
} from "react-leaflet";
import { apiUrl } from "../../shared/api";
import "leaflet/dist/leaflet.css";

type Pharmacy = {
  id: string;
  pharmacyName: string;
  address: string;
  city: string;
  district: string;
  latitude?: number;
  longitude?: number;
  openingHours?: unknown[];
};

type PharmacyResponse = {
  success: boolean;
  message?: string;
  data: Pharmacy[];
};

const Pharmacies: React.FC = () => {
  const [search, setSearch] = useState("");
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const loadPharmacies = async () => {
      try {
        setLoading(true);
        setError("");

        const response = await fetch(apiUrl("/api/v1/public/pharmacies"));

        if (!response.ok) {
          throw new Error("Unable to retrieve pharmacies.");
        }

        const result: PharmacyResponse = await response.json();

        if (!result.success) {
          throw new Error(result.message || "Unable to retrieve pharmacies.");
        }

        if (!cancelled) {
          setPharmacies(result.data || []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Something went wrong while loading pharmacies.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadPharmacies();

    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = pharmacies.filter((pharmacy) =>
    `${pharmacy.pharmacyName} ${pharmacy.city} ${pharmacy.district} ${pharmacy.address}`
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  );

  const pharmaciesWithCoordinates = filtered.filter(
    (pharmacy) =>
      typeof pharmacy.latitude === "number" &&
      typeof pharmacy.longitude === "number" &&
      Number.isFinite(pharmacy.latitude) &&
      Number.isFinite(pharmacy.longitude) &&
      pharmacy.latitude >= -90 &&
      pharmacy.latitude <= 90 &&
      pharmacy.longitude >= -180 &&
      pharmacy.longitude <= 180,
  );

  return (
    <div className="bg-white text-[#103f35]">
      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 mb-3">
            Community Directory
          </p>

          <h1 className="text-4xl font-light">Find a Pharmacy</h1>

          <p className="text-gray-500 mt-4">
            Explore approved pharmacies participating in AidFast.
          </p>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 py-12">
        <div className="max-w-5xl mx-auto flex items-center gap-4 border border-gray-200 rounded-md px-5 py-4">
          <span className="text-emerald-700" aria-hidden="true">
            &#9906;
          </span>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by pharmacy name, town, or area"
            aria-label="Search pharmacies"
            className="w-full outline-none text-gray-700 text-sm"
          />
        </div>

        <div className="mt-14">
          <h2 className="text-3xl font-light">Nearby Pharmacies</h2>

          <p className="text-gray-500 mt-2">
            {loading
              ? "Loading pharmacies..."
              : `${filtered.length} locations found`}
          </p>
        </div>

        {!loading && !error && (
          <div className="mt-10 h-[350px] md:h-[450px] rounded-xl border border-gray-300 overflow-hidden shadow-sm">
            <MapContainer
              center={[7.09, 79.99]}
              zoom={10}
              scrollWheelZoom={true}
              className="w-full h-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              {pharmaciesWithCoordinates.map((pharmacy) => (
                <CircleMarker
                  key={pharmacy.id}
                  center={[pharmacy.latitude!, pharmacy.longitude!]}
                  radius={9}
                  pathOptions={{
                    color: "#ffffff",
                    fillColor: "#047857",
                    fillOpacity: 1,
                    weight: 2,
                  }}
                >
                  <Popup>
                    <strong>{pharmacy.pharmacyName}</strong>
                    <br />
                    {pharmacy.address}
                    <br />
                    <Link to={`/pharmacies/${pharmacy.id}`}>
                      View Pharmacy
                    </Link>
                  </Popup>
                </CircleMarker>
              ))}
            </MapContainer>
          </div>
        )}

        {!loading &&
          !error &&
          pharmaciesWithCoordinates.length === 0 &&
          filtered.length > 0 && (
            <p className="text-center text-gray-500 mt-4">
              Map locations are not available for these pharmacies yet.
            </p>
          )}

        {loading && (
          <p className="text-center text-gray-500 py-10">
            Loading approved pharmacies...
          </p>
        )}

        {!loading && error && (
          <p className="text-center text-red-600 py-10">{error}</p>
        )}

        {!loading && !error && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-10">
            {filtered.map((pharmacy) => (
              <div
                key={pharmacy.id}
                className="border border-emerald-200 rounded-xl p-5 flex flex-col min-h-[260px]"
              >
                <div className="flex justify-end">
                  <span className="text-xs px-3 py-1 rounded-full font-semibold bg-emerald-100 text-emerald-700">
                    Approved Listing
                  </span>
                </div>

                <h3 className="text-lg font-semibold mt-2">
                  {pharmacy.pharmacyName}
                </h3>

                <p className="text-gray-500 text-xs mt-2">
                  {pharmacy.address}
                </p>

                <p className="text-sm text-gray-700 mt-2">
                  {[pharmacy.city, pharmacy.district]
                    .filter(Boolean)
                    .join(", ")}
                </p>

                {pharmacy.openingHours &&
                  pharmacy.openingHours.length > 0 && (
                    <>
                      <p className="uppercase text-xs text-gray-400 font-semibold mt-5">
                        Opening Hours
                      </p>

                      {pharmacy.openingHours.map((hour, index) => (
                        <p key={index} className="text-sm text-gray-700">
                          {typeof hour === "string" ? hour : ""}
                        </p>
                      ))}
                    </>
                  )}

                <div className="mt-auto pt-6">
                  <Link
                    to={`/pharmacies/${pharmacy.id}`}
                    className="inline-block border border-emerald-600 text-emerald-800 rounded px-4 py-2 text-xs font-semibold hover:bg-emerald-50"
                  >
                    View Pharmacy
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && !error && filtered.length === 0 && (
          <p className="text-center text-gray-500 py-10">
            {pharmacies.length === 0
              ? "No approved pharmacies are currently available."
              : "No pharmacies found matching your search."}
          </p>
        )}
      </section>
    </div>
  );
};

export default Pharmacies;
