
import React from "react";
import { Link } from "react-router-dom";

const AboutUs: React.FC = () => {
  return (
    <main className="bg-white text-[#103f35]">
      <section className="bg-[#f1f8f3] py-20">
        <div className="max-w-6xl mx-auto px-6">
          <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 mb-3">
            About AidFast
          </p>
          <h1 className="text-4xl md:text-5xl font-light">
            Making Medicine Access Easier
          </h1>
          <p className="text-gray-600 mt-6 max-w-2xl leading-7">
            AidFast is a community-focused pharmacy information platform
            designed to help people find medicines and connect with
            participating pharmacies more easily.
          </p>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 py-16 grid md:grid-cols-2 gap-12">
        <div>
          <h2 className="text-2xl font-semibold mb-4">Our Purpose</h2>
          <p className="text-gray-600 leading-7">
            Finding a required medicine can take time, especially when people
            need to contact several pharmacies individually. AidFast aims to
            make this process easier by bringing participating pharmacy
            information and medicine request facilities together.
          </p>
        </div>

        <div>
          <h2 className="text-2xl font-semibold mb-4">Our Solution</h2>
          <p className="text-gray-600 leading-7">
            Through AidFast, community members can search for medicines,
            explore participating pharmacies, submit availability requests
            and track responses using a private request reference.
          </p>
        </div>
      </section>

      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <h2 className="text-2xl font-semibold mb-8 text-center">
            What AidFast Offers
          </h2>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                title: "Medicine Search",
                description: "Search the available public medicine catalogue.",
              },
              {
                title: "Pharmacy Directory",
                description: "Explore approved participating pharmacies.",
              },
              {
                title: "Availability Requests",
                description: "Send medicine requests to eligible pharmacies.",
              },
              {
                title: "Request Tracking",
                description: "Check responses using your private tracking details.",
              },
            ].map((item) => (
              <div key={item.title} className="bg-white rounded-xl p-6 shadow-sm">
                <h3 className="font-semibold text-lg mb-3">{item.title}</h3>
                <p className="text-gray-600 text-sm leading-6">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-6 py-16 text-center">
        <h2 className="text-2xl font-semibold">Explore AidFast</h2>
        <p className="text-gray-600 mt-3 mb-7">
          Start by searching for a medicine or exploring participating pharmacies.
        </p>
        <div className="flex flex-wrap justify-center gap-4">
          <Link
            to="/find-medicines"
            className="bg-emerald-700 text-white px-6 py-3 rounded-md hover:bg-emerald-800"
          >
            Find Medicine
          </Link>
          <Link
            to="/pharmacies"
            className="border border-emerald-700 text-emerald-800 px-6 py-3 rounded-md hover:bg-emerald-50"
          >
            Find Pharmacies
          </Link>
        </div>
      </section>
    </main>
  );
};

export default AboutUs;
