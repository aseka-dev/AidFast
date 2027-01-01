
import React from "react";
import { Link } from "react-router-dom";

const HowItWorks: React.FC = () => {
  const steps = [
    {
      number: "01",
      title: "Search for a Medicine",
      description:
        "Search using a medicine's generic name or brand/trade name to explore matching medicines in the public catalogue.",
    },
    {
      number: "02",
      title: "Explore Availability",
      description:
        "Review simplified availability information and explore participating pharmacies.",
    },
    {
      number: "03",
      title: "Submit a Medicine Request",
      description:
        "If you cannot find the medicine you need, submit an availability request for your preferred area or a specific participating pharmacy.",
    },
    {
      number: "04",
      title: "Save Your Tracking Details",
      description:
        "After submitting your request, securely save the request reference and private tracking token shown in your confirmation.",
    },
    {
      number: "05",
      title: "Check Pharmacy Responses",
      description:
        "Return to the tracking page and enter your request reference and tracking token to view available pharmacy responses.",
    },
  ];

  return (
    <main className="bg-white text-[#103f35]">
      <section className="bg-[#f1f8f3] py-20">
        <div className="max-w-6xl mx-auto px-6">
          <p className="uppercase tracking-widest text-xs font-bold text-emerald-700 mb-3">
            How AidFast Works
          </p>
          <h1 className="text-4xl md:text-5xl font-light">
            Finding Medicine Made Easier
          </h1>
          <p className="text-gray-600 mt-6 max-w-2xl leading-7">
            AidFast helps community members search for medicines, explore
            participating pharmacies and submit availability requests
            through a simple online process.
          </p>
        </div>
      </section>

      <section className="max-w-4xl mx-auto px-6 py-16">
        <div className="text-center mb-12">
          <h2 className="text-2xl font-semibold">Your Journey with AidFast</h2>
          <p className="text-gray-600 mt-3">
            Follow these steps to use the community medicine access portal.
          </p>
        </div>

        <div className="space-y-8">
          {steps.map((step) => (
            <div key={step.number} className="flex gap-5 items-start">
              <div className="shrink-0 w-12 h-12 rounded-full bg-emerald-700 text-white flex items-center justify-center font-semibold">
                {step.number}
              </div>
              <div className="pt-1">
                <h3 className="text-lg font-semibold">{step.title}</h3>
                <p className="text-gray-600 leading-7 mt-2">
                  {step.description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[#f1f8f3] py-16">
        <div className="max-w-5xl mx-auto px-6">
          <h2 className="text-2xl font-semibold text-center mb-8">
            Important Information
          </h2>

          <div className="grid md:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl p-6 shadow-sm">
              <h3 className="font-semibold text-lg mb-3">
                Keep Your Tracking Details Private
              </h3>
              <p className="text-gray-600 text-sm leading-6">
                Your request reference and tracking token are required to
                retrieve your request information. Keep both details safe
                and do not share them publicly.
              </p>
            </div>

            <div className="bg-white rounded-xl p-6 shadow-sm">
              <h3 className="font-semibold text-lg mb-3">
                Availability Can Change
              </h3>
              <p className="text-gray-600 text-sm leading-6">
                Availability information and pharmacy responses may change.
                Contact the pharmacy to confirm current availability before
                travelling.
              </p>
            </div>
          </div>

          <p className="text-gray-500 text-sm text-center mt-8 leading-6">
            AidFast provides medicine availability information and request
            facilities. It does not provide medical advice or replace
            professional guidance from a pharmacist or healthcare provider.
          </p>
        </div>
      </section>

      <section className="max-w-5xl mx-auto px-6 py-16 text-center">
        <h2 className="text-2xl font-semibold">Ready to Get Started?</h2>
        <p className="text-gray-600 mt-3 mb-7">
          Search for a medicine or submit an availability request.
        </p>

        <div className="flex flex-wrap justify-center gap-4">
          <Link
            to="/find-medicines"
            className="bg-emerald-700 text-white px-6 py-3 rounded-md hover:bg-emerald-800"
          >
            Find Medicine
          </Link>

          <Link
            to="/request-medicine"
            className="border border-emerald-700 text-emerald-800 px-6 py-3 rounded-md hover:bg-emerald-50"
          >
            Request Medicine
          </Link>

          <Link
            to="/track-request"
            className="border border-emerald-700 text-emerald-800 px-6 py-3 rounded-md hover:bg-emerald-50"
          >
            Track Request
          </Link>
        </div>
      </section>
    </main>
  );
};

export default HowItWorks;
