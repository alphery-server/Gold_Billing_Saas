"use server";

import { getActiveTenantContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { EstimateStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";

export interface EstimateItemInput {
  productId: string;
  productName: string;
  grossWeight: number;
  netWeight: number;
  goldRatePerGram: number;
  makingCharge: number;
  stoneCharge: number;
  quantity: number;
}

export interface CreateEstimateInput {
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  discountAmount?: number;
  items: EstimateItemInput[];
}

export async function createEstimateAction(input: CreateEstimateInput) {
  try {
    const { session, tenantId } = await getActiveTenantContext();

    if (!input.items || input.items.length === 0) {
      throw new Error("Estimate must contain at least one item.");
    }

    const storeSetting = await prisma.storeSetting.findUnique({
      where: { tenantId },
    });
    const estimatePrefix = storeSetting?.estimatePrefix || "EST-2026-";
    const gstPct = Number(storeSetting?.goldGstPercent ?? 3.0);

    // Customer resolution
    let customerId = input.customerId;
    if (!customerId && input.customerPhone) {
      let customer = await prisma.customer.findFirst({
        where: { tenantId, phone: input.customerPhone },
      });
      if (!customer && input.customerName) {
        customer = await prisma.customer.create({
          data: {
            tenantId,
            name: input.customerName,
            phone: input.customerPhone,
          },
        });
      }
      customerId = customer?.id;
    }

    const count = await prisma.estimate.count({ where: { tenantId } });
    const estimateNumber = `${estimatePrefix}${(count + 1).toString().padStart(4, "0")}`;

    let grossAmount = 0;
    const itemsData = input.items.map((item) => {
      const goldValue = Math.round(item.netWeight * item.goldRatePerGram * 100) / 100;
      const totalAmount =
        Math.round((goldValue + item.makingCharge + item.stoneCharge) * item.quantity * 100) / 100;
      grossAmount += totalAmount;

      return {
        productId: item.productId,
        productName: item.productName,
        grossWeight: item.grossWeight,
        netWeight: item.netWeight,
        goldRatePerGram: item.goldRatePerGram,
        goldValue,
        makingCharge: item.makingCharge,
        stoneCharge: item.stoneCharge,
        quantity: item.quantity,
        totalAmount,
      };
    });

    const discountAmount = input.discountAmount || 0;
    const taxableAmount = Math.max(0, grossAmount - discountAmount);
    const taxAmount = Math.round(taxableAmount * (gstPct / 100) * 100) / 100;
    const netAmount = Math.round((taxableAmount + taxAmount) * 100) / 100;

    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + 7);

    const estimate = await prisma.estimate.create({
      data: {
        tenantId,
        customerId,
        estimateNumber,
        estimateDate: new Date(),
        expiryDate,
        goldRateSnapshot: {
          ratePerGram: input.items[0]?.goldRatePerGram ?? 0,
          lockedAt: new Date().toISOString(),
        },
        grossAmount,
        discountAmount,
        taxAmount,
        netAmount,
        status: EstimateStatus.PENDING,
        notes: input.notes,
        items: {
          create: itemsData,
        },
      },
      include: {
        items: {
          include: {
            product: {
              include: { purity: true },
            },
          },
        },
        customer: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: session.userId,
        action: "CREATE_ESTIMATE",
        entity: "Estimate",
        entityId: estimate.id,
        newValues: { estimateNumber, netAmount },
      },
    });

    revalidatePath("/estimates");
    revalidatePath("/dashboard");

    return {
      success: true,
      estimate: {
        id: estimate.id,
        estimateNumber: estimate.estimateNumber,
        estimateDate: estimate.estimateDate.toISOString(),
        expiryDate: estimate.expiryDate ? estimate.expiryDate.toISOString() : null,
        customer: estimate.customer
          ? { id: estimate.customer.id, name: estimate.customer.name, phone: estimate.customer.phone }
          : null,
        items: estimate.items.map((i) => ({
          id: i.id,
          productName: i.productName,
          purity: i.product?.purity?.name ?? "22K",
          grossWeight: Number(i.grossWeight),
          netWeight: Number(i.netWeight),
          goldRatePerGram: Number(i.goldRatePerGram),
          goldValue: Number(i.goldValue),
          makingCharge: Number(i.makingCharge),
          stoneCharge: Number(i.stoneCharge),
          quantity: i.quantity,
          totalAmount: Number(i.totalAmount),
        })),
        grossAmount: Number(estimate.grossAmount),
        discountAmount: Number(estimate.discountAmount),
        taxAmount: Number(estimate.taxAmount),
        netAmount: Number(estimate.netAmount),
        status: estimate.status,
        notes: estimate.notes || "",
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to create estimate.";
    return { success: false, error: message };
  }
}

export async function updateEstimateStatusAction(estimateId: string, status: EstimateStatus) {
  try {
    const { session, tenantId } = await getActiveTenantContext();

    const updated = await prisma.estimate.update({
      where: { id: estimateId, tenantId },
      data: { status },
    });

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: session.userId,
        action: `ESTIMATE_STATUS_${status}`,
        entity: "Estimate",
        entityId: estimateId,
      },
    });

    revalidatePath("/estimates");
    revalidatePath("/dashboard");
    return {
      success: true,
      estimate: {
        id: updated.id,
        status: updated.status,
        netAmount: Number(updated.netAmount),
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to update estimate status.";
    return { success: false, error: message };
  }
}
