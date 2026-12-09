"use server";

import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { finalizeSale, FinalizeSaleInput } from "@/server/sales/pos";
import { revalidatePath } from "next/cache";

export async function finalizePOSSaleAction(
  input: Omit<FinalizeSaleInput, "tenantId" | "userId" | "branchId"> & { branchId?: string }
) {
  try {
    const { session, tenantId } = await getActiveTenantContext();
    if (!tenantId) {
      return { success: false, error: "No active tenant context found." };
    }

    const branch = await prisma.branch.findFirst({
      where: { tenantId },
      orderBy: { isDefault: "desc" },
    });

    if (!branch && !input.branchId) {
      return { success: false, error: "No active showroom branch configured." };
    }

    const result = await finalizeSale({
      ...input,
      tenantId,
      branchId: input.branchId || branch!.id,
      userId: session.userId,
    });

    revalidatePath("/billing");
    revalidatePath("/invoices");
    revalidatePath("/estimates");
    revalidatePath("/inventory");
    revalidatePath("/products");
    revalidatePath("/customers");
    revalidatePath("/dashboard");
    revalidatePath("/reports");

    return {
      success: true,
      invoiceNumber: result.invoiceNumber,
      saleId: result.sale.id,
      totalNetAmount: result.totalNetAmount,
      totalGoldWeightSold: result.totalGoldWeightSold,
    };
  } catch (error: unknown) {
    console.error("finalizePOSSaleAction error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to finalize sale in database.";
    return {
      success: false,
      error: message,
    };
  }
}

export async function searchProductsAction(query: string) {
  try {
    const { tenantId } = await getActiveTenantContext();
    if (!tenantId) return [];

    const trimmed = query.trim();
    if (!trimmed) return [];

    const [products, dbRates] = await Promise.all([
      prisma.product.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [
            { name: { contains: trimmed, mode: "insensitive" } },
            { sku: { contains: trimmed, mode: "insensitive" } },
            { barcode: { contains: trimmed, mode: "insensitive" } },
            { huid: { contains: trimmed, mode: "insensitive" } },
          ],
        },
        include: {
          inventory: true,
          purity: true,
          category: true,
          metal: true,
        },
        take: 25,
      }),
      prisma.goldRate.findMany({
        where: { tenantId },
        include: { purity: true },
        orderBy: { effectiveAt: "desc" },
        take: 40,
      }),
    ]);

    const rate22K = Number(dbRates.find((r) => r.purity?.name.includes("22"))?.ratePerGram ?? 0);

    return products.map((p) => {
      const pRate = Number(
        dbRates.find((r) => r.purityId === p.purityId)?.ratePerGram ?? rate22K
      );
      return {
        id: p.id,
        productId: p.id,
        purityId: p.purityId,
        name: p.name,
        sku: p.sku,
        category: p.category.name,
        metal: p.metal.name,
        purity: p.purity?.name ?? "22K",
        barcode: p.barcode ?? p.sku,
        huid: p.huid ?? "",
        grossWeight: Number(p.grossWeight),
        stoneWeight: Number(p.stoneWeight),
        netWeight: Number(p.netWeight),
        wastageType: p.wastageType,
        wastageValue: Number(p.wastageValue),
        makingChargeType: p.makingChargeType,
        makingChargeValue: Number(p.makingChargeValue),
        stoneChargeFixed: Number(p.stoneChargeFixed),
        goldRate: pRate,
        qty: 1,
        discount: 0,
        stockQty: p.inventory.reduce((sum, inv) => sum + inv.quantity, 0),
      };
    });
  } catch (error) {
    console.error("searchProductsAction error:", error);
    return [];
  }
}

export async function fetchCustomersAction() {
  try {
    const { tenantId } = await getActiveTenantContext();
    if (!tenantId) return [];

    return await prisma.customer.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        address: true,
        panNumber: true,
      },
      orderBy: { name: "asc" },
      take: 100,
    });
  } catch (error) {
    console.error("fetchCustomersAction error:", error);
    return [];
  }
}
