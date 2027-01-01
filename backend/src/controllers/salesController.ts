
import { Response } from "express";
import mongoose from "mongoose";
import { AuthRequest } from "../middleware/authMiddleware";
import auditLogger from "../utils/auditLogger";

import {
  createSaleService,
  getSalesService,
  getSaleByIdService,
  completeSaleService,
  SalesWorkflowError
} from "../services/salesService";
import { StockPostingError } from "../services/stockPostingRules";

const getPharmacy = (
  req: AuthRequest,
  res: Response
): string | null => {
  const pharmacyId = req.params.pharmacyId as string;

  if (
    !mongoose.isValidObjectId(pharmacyId) ||
    req.user?.pharmacyId !== pharmacyId
  ) {
    res.status(403).json({
      success: false,
      message: "Unauthorized pharmacy"
    });
    return null;
  }

  return pharmacyId;
};

export const createSale = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const sale = await createSaleService({
      pharmacyId,
      createdBy: req.user!.userId,
      items: req.body.items
    });

    const saleId = String((sale as { _id?: unknown; id?: unknown })?._id ??
      (sale as { id?: unknown })?.id ?? "");
    await auditLogger({
      userId: req.user!.userId,
      pharmacyId,
      action: 'SALE_CREATED',
      entity: 'Sale',
      entityId: saleId,
      description: `Created sale with ${req.body.items?.length || 0} item(s)`,
      ipAddress: req.ip
    });

    res.status(201).json({
      success: true,
      message: "Draft sale created",
      data: sale
    });
  } catch (error) {
    if (error instanceof SalesWorkflowError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
      return;
    }
    if (error instanceof mongoose.Error.ValidationError ||
        error instanceof mongoose.Error.CastError) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    if (error instanceof StockPostingError) {
      res.status(error.httpStatus).json({
        success: false,
        message: error.message
      });
      return;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 20
    ) {
      res.status(503).json({
        success: false,
        message: "Sale completion requires MongoDB transaction support"
      });
      return;
    }
    console.error("Unable to create sale:", error);
    res.status(500).json({
      success: false,
      message: "Unable to create sale"
    });
  }
};

export const getSales = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const sales = await getSalesService(pharmacyId);
    res.json({ success: true, data: sales });
  } catch (error) {
    console.error("Unable to retrieve sales:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve sales"
    });
  }
};

export const getSaleById = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  try {
    const sale = await getSaleByIdService(
      req.params.id as string,
      pharmacyId
    );

    if (!sale) {
      res.status(404).json({
        success: false,
        message: "Sale not found"
      });
      return;
    }

    res.json({ success: true, data: sale });
  } catch (error) {
    if (error instanceof SalesWorkflowError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
      return;
    }
    if (error instanceof StockPostingError) {
      res.status(error.httpStatus).json({
        success: false,
        message: error.message
      });
      return;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 20
    ) {
      res.status(503).json({
        success: false,
        message: "Sale completion requires MongoDB transaction support"
      });
      return;
    }
    console.error("Unable to retrieve sale:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve sale"
    });
  }
};

export const completeSale = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const pharmacyId = getPharmacy(req, res);
  if (!pharmacyId) return;

  const saleId = req.params.id as string;

  try {
    const sale = await completeSaleService(
      saleId,
      pharmacyId,
      req.user!.userId
    );

    await auditLogger({
      userId: req.user!.userId,
      pharmacyId,
      action: "SALE_COMPLETED",
      entity: "Sale",
      entityId: saleId,
      description: `Completed dispensing for sale ${saleId}`,
      ipAddress: req.ip
    });

    res.status(200).json({
      success: true,
      message: "Sale completed successfully",
      data: sale
    });
  } catch (error) {
    if (error instanceof SalesWorkflowError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message
      });
      return;
    }
    if (error instanceof StockPostingError) {
      res.status(error.httpStatus).json({ success: false, message: error.message });
      return;
    }
    console.error("Unable to complete sale:", error);
    res.status(500).json({ success: false, message: "Unable to complete sale" });
  }
};
