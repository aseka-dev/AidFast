import { Response } from "express";
import { AuthRequest } from "../middleware/authMiddleware";

import RequestRecipient from "../models/RequestRecipient";
import MedicineAvailabilityRequest from "../models/MedicineAvailabilityRequest";
import PharmacyRequestResponse from "../models/PharmacyRequestResponse";

import { decryptPhone } from "../utils/phoneEncryption";

export const listCommunityRequests = async (
  req: AuthRequest,
  res: Response,
): Promise<void> => {
  try {
    const pharmacyId = req.user?.pharmacyId;

    if (!pharmacyId) {
      res.status(403).json({
        success: false,
        message: "Pharmacy authorization required",
      });
      return;
    }

    // Extra protection: verify permission in the controller.
    const permissions = req.user?.permissions ?? [];

    if (
      !permissions.includes("*") &&
      !permissions.includes("requests:*") &&
      !permissions.includes("requests:read")
    ) {
      res.status(403).json({
        success: false,
        message: "Permission denied",
      });
      return;
    }

    // Find only requests routed to this pharmacy.
    const recipients = await RequestRecipient.find({
      pharmacyId,
      deliveryStatus: { $ne: "DECLINED" },
    }).sort({ createdAt: -1 });

    const responses = await PharmacyRequestResponse.find({
      requestRecipientId: { $in: recipients.map((recipient) => recipient._id) },
    })
      .select("requestRecipientId responseStatus respondedAt")
      .lean();
    const responseByRecipient = new Map(
      responses.map((response) => [response.requestRecipientId.toString(), response]),
    );
    const results = [];
    const seenRequestIds = new Set<string>();

    for (const recipient of recipients) {
      const requestId = recipient.requestId.toString();
      if (seenRequestIds.has(requestId)) continue;
      seenRequestIds.add(requestId);

      const medicineRequest = await MedicineAvailabilityRequest.findById(
        recipient.requestId,
      ).select("+phoneEncrypted");

      if (!medicineRequest) {
        continue;
      }

      results.push({
        requestId: medicineRequest.id,
        hasResponded: responseByRecipient.has(recipient._id.toString()),
        pharmacyResponse: responseByRecipient.get(recipient._id.toString())?.responseStatus,
        medicineName: medicineRequest.medicineName,
        preferredBrandTradeName: medicineRequest.preferredBrandTradeName,
        strength: medicineRequest.strength,
        dosageForm: medicineRequest.dosageForm,
        additionalDetails: medicineRequest.additionalDetails,
        contactPreference: medicineRequest.contactPreference,
        phone:
          ["ADMIN", "PHARMACIST"].includes(
            (req.user?.role || "").toUpperCase(),
          ) &&
          medicineRequest.contactPreference === "PHONE" &&
          medicineRequest.phoneEncrypted
            ? decryptPhone(medicineRequest.phoneEncrypted)
            : null,
        requestStatus: medicineRequest.requestStatus,
        deliveryStatus: recipient.deliveryStatus,
        contactStatus: recipient.contactStatus,
        respondedAt: recipient.respondedAt ?? null,
        submittedAt: medicineRequest.submittedAt,
      });
    }

    res.status(200).json({
      success: true,
      count: results.length,
      requests: results,
    });
  } catch (error) {
    console.error("Unable to retrieve community requests");

    res.status(500).json({
      success: false,
      message: "Unable to retrieve community requests",
    });
  }
};

export const submitCommunityRequestResponse = async (
  req: AuthRequest,
  res: Response,
): Promise<void> => {
  try {
    const pharmacyId = req.user?.pharmacyId;
    const userId = req.user?.userId;
    const { requestId } = req.params;
    const { responseStatus, responseMessage } = req.body ?? {};

    if (!pharmacyId || !userId) {
      res.status(403).json({
        success: false,
        message: "Pharmacy authorization required",
      });
      return;
    }

    // Verify response permission.
    const permissions = req.user?.permissions ?? [];

    if (
      !permissions.includes("*") &&
      !permissions.includes("requests:*") &&
      !permissions.includes("requests:respond")
    ) {
      res.status(403).json({
        success: false,
        message: "Permission denied",
      });
      return;
    }

    // Validate request ID.
    if (typeof requestId !== "string" || !/^[0-9a-fA-F]{24}$/.test(requestId)) {
      res.status(400).json({
        success: false,
        message: "Invalid request ID",
      });
      return;
    }

    // Validate response status.
    const allowedStatuses = [
      "AVAILABLE",
      "LOW_AVAILABILITY",
      "OUT_OF_STOCK",
      "UNABLE_TO_CONFIRM",
    ];

    if (!allowedStatuses.includes(responseStatus)) {
      res.status(400).json({
        success: false,
        message: "Invalid response status",
      });
      return;
    }

    if (
      responseMessage !== undefined &&
      (typeof responseMessage !== "string" ||
        responseMessage.trim().length > 1000)
    ) {
      res.status(400).json({
        success: false,
        message: "Response message must be 1000 characters or fewer",
      });
      return;
    }

    // Verify that this request was routed to this pharmacy.
    const recipient = await RequestRecipient.findOne({
      requestId,
      pharmacyId,
      deliveryStatus: { $ne: "DECLINED" },
    });

    if (!recipient) {
      res.status(403).json({
        success: false,
        message: "You are not authorized to respond to this request",
      });
      return;
    }

    // Verify that the original request exists and is active.
    const medicineRequest =
      await MedicineAvailabilityRequest.findById(requestId);

    if (!medicineRequest) {
      res.status(404).json({
        success: false,
        message: "Medicine request not found",
      });
      return;
    }

    if (
      medicineRequest.requestStatus === "CLOSED" ||
      medicineRequest.requestStatus === "CANCELLED"
    ) {
      res.status(409).json({
        success: false,
        message: "This medicine request is no longer accepting responses",
      });
      return;
    }

    // Prevent duplicate responses from the same recipient pharmacy.
    const existingResponse = await PharmacyRequestResponse.findOne({
      requestRecipientId: recipient._id,
    });

    if (existingResponse) {
      res.status(409).json({
        success: false,
        message: "Your pharmacy has already responded to this request",
      });
      return;
    }

    // Save the pharmacy response.
    const response = await PharmacyRequestResponse.create({
      requestRecipientId: recipient._id,
      requestId: medicineRequest._id,
      pharmacyId,
      respondedBy: userId,
      responseStatus,
      responseMessage: responseMessage?.trim() || undefined,
      respondedAt: new Date(),
      isVisibleToRequester: true,
    });

    // Record when the pharmacy responded.
    recipient.respondedAt = response.respondedAt;
    await recipient.save();

    // Update only the request status without validating unrelated legacy fields.
    if (medicineRequest.requestStatus === "ROUTED") {
      await MedicineAvailabilityRequest.updateOne(
        {
          _id: medicineRequest._id,
          requestStatus: "ROUTED",
        },
        {
          $set: { requestStatus: "RESPONSES_RECEIVED" },
        },
      );
    }
    res.status(201).json({
      success: true,
      message: "Pharmacy response submitted successfully",
      response: {
        responseStatus: response.responseStatus,
        responseMessage: response.responseMessage,
        respondedAt: response.respondedAt,
      },
    });
  } catch (error) {
    // Handle duplicate submissions enforced by the unique database index.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      res.status(409).json({
        success: false,
        message: "Your pharmacy has already responded to this request",
      });
      return;
    }

    console.error("Unable to submit community request response:", error);

    res.status(500).json({
      success: false,
      message: "Unable to submit pharmacy response",
    });
  }
};
