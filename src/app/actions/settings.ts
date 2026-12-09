"use server";

import { getActiveTenantContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";

export interface HardwareSettingsInput {
  invoiceType: string;
  printShopLogo: boolean;
  printHuidQrCode: boolean;
  scaleConnected: boolean;
  scaleComPort: string;
  scaleBaudRate: number;
  termsFooter: string;
}

export interface UpdateStoreSettingsInput {
  name?: string;
  phone?: string;
  address?: string;
  gstin?: string;
  panNumber?: string;
  tradeLegalName?: string;
  bisLicenseNumber?: string;
  ahcCenterName?: string;
  invoicePrefix?: string;
  estimatePrefix?: string;
  goldGstPercent?: number;
  makingGstPercent?: number;
  cashPanLimit?: number;
  enforceHuid?: boolean;
  allowNegativeStock?: boolean;
  hardware?: HardwareSettingsInput;
}

export async function updateStoreSettingsAction(input: UpdateStoreSettingsInput) {
  try {
    const { session, tenantId } = await getActiveTenantContext();

    await prisma.$transaction(async (tx) => {
      // 1. Update Tenant
      await tx.tenant.update({
        where: { id: tenantId },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.phone !== undefined && { phone: input.phone || null }),
          ...(input.address !== undefined && { address: input.address || null }),
          ...(input.gstin !== undefined && { gstin: input.gstin || null }),
          ...(input.panNumber !== undefined && { panNumber: input.panNumber || null }),
        },
      });

      // 2. Upsert StoreSetting
      await tx.storeSetting.upsert({
        where: { tenantId },
        update: {
          tradeLegalName: input.tradeLegalName,
          bisLicenseNumber: input.bisLicenseNumber,
          ahcCenterName: input.ahcCenterName,
          invoicePrefix: input.invoicePrefix || "INV-2026-",
          estimatePrefix: input.estimatePrefix || "EST-2026-",
          goldGstPercent: input.goldGstPercent ?? 3.0,
          makingGstPercent: input.makingGstPercent ?? 5.0,
          cashPanLimit: input.cashPanLimit ?? 200000,
          enforceHuid: input.enforceHuid ?? true,
          allowNegativeStock: input.allowNegativeStock ?? false,
        },
        create: {
          tenantId,
          tradeLegalName: input.tradeLegalName,
          bisLicenseNumber: input.bisLicenseNumber,
          ahcCenterName: input.ahcCenterName,
          invoicePrefix: input.invoicePrefix || "INV-2026-",
          estimatePrefix: input.estimatePrefix || "EST-2026-",
          goldGstPercent: input.goldGstPercent ?? 3.0,
          makingGstPercent: input.makingGstPercent ?? 5.0,
          cashPanLimit: input.cashPanLimit ?? 200000,
          enforceHuid: input.enforceHuid ?? true,
          allowNegativeStock: input.allowNegativeStock ?? false,
        },
      });

      // 3. Persist Hardware & Printer configuration if supplied
      if (input.hardware) {
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: session.userId,
            action: "UPDATE_HARDWARE_SETTINGS",
            entity: "HardwareSetting",
            newValues: JSON.parse(JSON.stringify(input.hardware)),
          },
        });
      }

      // 4. Audit log
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: session.userId,
          action: "UPDATE_SETTINGS",
          entity: "StoreSetting",
          newValues: JSON.parse(JSON.stringify(input)),
        },
      });
    });

    revalidatePath("/settings");
    revalidatePath("/billing");
    revalidatePath("/invoices");
    revalidatePath("/estimates");
    revalidatePath("/products");
    revalidatePath("/dashboard");
    revalidatePath("/reports");

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to update store settings." };
  }
}
