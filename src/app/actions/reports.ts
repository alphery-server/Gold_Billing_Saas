"use server";

import { getActiveTenantContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { openShift, closeAndReconcileShift } from "@/server/shifts/service";
import { revalidatePath } from "next/cache";

export async function recordPhysicalStockAuditAction(counts: Record<string, number>) {
  try {
    const { session, tenantId } = await getActiveTenantContext();

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: session.userId,
        action: "PHYSICAL_STOCK_AUDIT",
        entity: "GoldReconciliation",
        newValues: counts,
      },
    });

    revalidatePath("/reports");
    revalidatePath("/inventory");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to record audit." };
  }
}

export async function openShiftAction(openingCash: number, branchId?: string) {
  try {
    const { session, tenantId } = await getActiveTenantContext();
    if (!Number.isFinite(openingCash) || openingCash < 0) {
      return { success: false, error: "Opening cash float must be zero or positive." };
    }

    const branch =
      branchId && branchId !== "ALL"
        ? await prisma.branch.findFirst({ where: { id: branchId, tenantId, isActive: true } })
        : await prisma.branch.findFirst({ where: { tenantId, isActive: true }, orderBy: { createdAt: "asc" } });

    if (!branch) {
      return { success: false, error: "No active branch found for this tenant." };
    }

    const activeShift = await prisma.shift.findFirst({
      where: { tenantId, branchId: branch.id, isLocked: false },
    });
    if (activeShift) {
      return {
        success: false,
        error: `Shift #${activeShift.shiftNumber} is already open. Close it before opening a new shift.`,
      };
    }

    const shift = await openShift({
      tenantId,
      branchId: branch.id,
      userId: session.userId,
      openingCash: Math.round(openingCash * 100) / 100,
    });

    revalidatePath("/reports");
    revalidatePath("/dashboard");
    return { success: true, shiftNumber: shift.shiftNumber, shiftId: shift.id };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to open shift." };
  }
}

export async function closeShiftAction(shiftId: string, actualCash: number, notes?: string) {
  try {
    const { session, tenantId } = await getActiveTenantContext();
    if (!Number.isFinite(actualCash) || actualCash < 0) {
      return { success: false, error: "Actual counted drawer cash must be zero or positive." };
    }

    const result = await closeAndReconcileShift({
      tenantId,
      shiftId,
      actualCash: Math.round(actualCash * 100) / 100,
      approvedById: session.userId,
      notes,
    });

    revalidatePath("/reports");
    revalidatePath("/dashboard");
    return {
      success: true,
      expectedCash: result.expectedCash,
      actualCash: result.actualCash,
      cashVariance: result.cashVariance,
    };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to close shift." };
  }
}
