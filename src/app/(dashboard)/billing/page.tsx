import type { Metadata } from "next";
import BillingClient, { BillingCartItem } from "./BillingClient";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { buildShopDetails } from "@/lib/shop-details";

export const metadata: Metadata = {
  title: "POS Billing",
  description: "Create new jewellery invoices with live gold rate pricing, barcode scanning, and multi-mode payments.",
};

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ estimateId?: string }>;
}) {
  const { session, tenantId } = await getActiveTenantContext();
  const resolvedParams = await searchParams;
  const estimateId = resolvedParams?.estimateId;

  const [tenant, dbProducts, dbRates, dbCustomers, storeSetting, hardwareAudit, estimate] =
    await Promise.all([
      prisma.tenant.findUnique({
        where: { id: tenantId },
      }),
      prisma.product.findMany({
        where: { tenantId, isActive: true },
        include: {
          inventory: true,
          purity: true,
          category: true,
          metal: true,
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.goldRate.findMany({
        where: { tenantId },
        include: { purity: true },
        orderBy: { effectiveAt: "desc" },
        take: 60,
      }),
      prisma.customer.findMany({
        where: { tenantId, isActive: true },
        select: {
          id: true,
          name: true,
          phone: true,
          address: true,
          city: true,
          panNumber: true,
        },
        orderBy: { name: "asc" },
        take: 100,
      }),
      prisma.storeSetting.findUnique({
        where: { tenantId },
      }),
      prisma.auditLog.findFirst({
        where: { tenantId, entity: "HardwareSetting" },
        orderBy: { createdAt: "desc" },
      }),
      estimateId
        ? prisma.estimate.findFirst({
            where: { id: estimateId, tenantId },
            include: {
              items: {
                include: {
                  product: {
                    include: {
                      inventory: true,
                      purity: true,
                      category: true,
                      metal: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve(null),
    ]);

  const rate22K = Number(
    dbRates.find((r) => r.purity?.name.includes("22"))?.ratePerGram ?? 0
  );

  const initialProducts: BillingCartItem[] = dbProducts.map((p) => {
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

  const initialCart: BillingCartItem[] = estimate
    ? estimate.items
        .filter((ei) => ei.product)
        .map((ei) => {
          const p = ei.product!;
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
            goldRate: Number(ei.goldRatePerGram),
            qty: ei.quantity,
            discount: 0,
            stockQty: p.inventory.reduce((sum, inv) => sum + inv.quantity, 0),
          };
        })
    : [];

  const hardwareValues =
    hardwareAudit?.newValues && typeof hardwareAudit.newValues === "object"
      ? (hardwareAudit.newValues as { termsFooter?: string })
      : {};

  return (
    <BillingClient
      initialProducts={initialProducts}
      active22KRate={rate22K}
      initialCustomers={dbCustomers}
      panThreshold={Number(storeSetting?.cashPanLimit ?? 200000)}
      goldGstPercent={Number(storeSetting?.goldGstPercent ?? 3.0)}
      allowNegativeStock={storeSetting?.allowNegativeStock ?? false}
      shopDetails={buildShopDetails(tenant, storeSetting)}
      cashierName={session.name || "Showroom Staff"}
      footerTerms={hardwareValues.termsFooter}
      initialCart={initialCart}
      initialSelectedCustomerId={estimate?.customerId ?? undefined}
      initialEstimateDiscount={estimate ? Number(estimate.discountAmount) : 0}
      convertingEstimateId={estimate?.id}
      convertingEstimateNumber={estimate?.estimateNumber}
    />
  );
}
