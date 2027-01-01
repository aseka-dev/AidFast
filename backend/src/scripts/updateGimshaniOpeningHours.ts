import dotenv from "dotenv";
import path from "path";
import mongoose from "mongoose";

import connectDB from "../config/db";
import Pharmacy from "../models/Pharmacy";

// Load backend environment variables
dotenv.config({
  path: path.resolve(__dirname, "../../.env"),
});

const updateOpeningHours = async (): Promise<void> => {
  try {
    console.log("Connecting to MongoDB...");
    await connectDB();

    const pharmacy = await Pharmacy.findOne({
      name: "Gimshani Pharmacy",
    });

    if (!pharmacy) {
      console.log("Gimshani Pharmacy was not found.");
      return;
    }

    pharmacy.openingHours = [
      "Monday-Sunday: 8:00 a.m. - 10:00 p.m.",
    ];

    await pharmacy.save();

    console.log("Opening hours updated successfully!");
    console.log("Monday-Sunday: 8:00 a.m. - 10:00 p.m.");
  } catch (error) {
    console.error("Update failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("MongoDB connection closed.");
  }
};

updateOpeningHours();