import type { Metadata } from "next";
import EstimatesClient, { EstimateRecord } from "./EstimatesClient";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { buildShopDetails } from "@/lib/shop-details";

export const metadata: Metadata = {
  title: "Estimates & Quotations",
  description: "Gold-rate-locked quotations for customers with Section 269ST compliance.",
};

export default async function EstimatesPage() {
  const { session, tenantId } = await getActiveTenantContext();

  const [tenant, storeSetting, dbEstimates, dbProducts, dbCustomers, dbRates] =
    await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.storeSetting.findUnique({ where: { tenantId } }),
      prisma.estimate.findMany({
        where: { tenantId },
        include: {
          customer: true,
          items: {
            include: {
              product: {
                include: { purity: true },
              },
            },
          },
        },
        orderBy: { estimateDate: "desc" },
      }),
      prisma.product.findMany({
        where: { tenantId, isActive: true },
        include: { purity: true },
        orderBy: { name: "asc" },
        take: 100,
      }),
      prisma.customer.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true, phone: true },
        orderBy: { name: "asc" },
        take: 100,
      }),
      prisma.goldRate.findMany({
        where: { tenantId },
        include: { purity: true },
        orderBy: { effectiveAt: "desc" },
        take: 60,
      }),
    ]);

  const rate22K = Number(
    dbRates.find((r) => r.purity?.name.includes("22"))?.ratePerGram ?? 0
  );

  const initialEstimates: EstimateRecord[] = dbEstimates.map((e) => {
    const dateStr = new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(e.estimateDate));

    const expStr = e.expiryDate
      ? new Intl.DateTimeFormat("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        }).format(new Date(e.expiryDate))
      : "—";

    const snapshotRate =
      e.items[0] ? Number(e.items[0].goldRatePerGram) : rate22K;

    return {
      id: e.id,
      estimateNumber: e.estimateNumber,
      estimateDate: dateStr,
      expiryDate: expStr,
      customer: e.customer?.name || "Walk-in Customer",
      phone: e.customer?.phone || "—",
      items: e.items.map((i) => ({
        id: i.id,
        sku: i.product?.sku || "SKU",
        huid: i.product?.huid ?? undefined,
        name: i.productName,
        weight: Number(i.grossWeight),
        netWeight: Number(i.netWeight),
        purity: i.product?.purity?.name || "22K",
        rate: Number(i.goldRatePerGram),
        makingCharge: Number(i.makingCharge),
        amount: Number(i.totalAmount),
        quantity: i.quantity,
      })),
      grossAmount: Number(e.grossAmount),
      discount: Number(e.discountAmount),
      tax: Number(e.taxAmount),
      netAmount: Number(e.netAmount),
      goldRateSnapshot:
        snapshotRate > 0 ? `₹${snapshotRate.toLocaleString("en-IN")}/g` : "—",
      status: e.status,
      notes: e.notes || "",
    };
  });

  const availableProducts = dbProducts.map((p) => {
    const prodRate = Number(
      dbRates.find((r) => r.purityId === p.purityId)?.ratePerGram ?? rate22K
    );
    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      purity: p.purity?.name || "22K",
      grossWeight: Number(p.grossWeight),
      netWeight: Number(p.netWeight),
      makingChargeValue: Number(p.makingChargeValue),
      stoneChargeFixed: Number(p.stoneChargeFixed),
      goldRate: prodRate,
    };
  });

  return (
    <EstimatesClient
      initialEstimates={initialEstimates}
      products={availableProducts}
      customers={dbCustomers}
      active22KRate={rate22K}
      gstRatePercent={Number(storeSetting?.goldGstPercent ?? 3.0)}
      shopDetails={buildShopDetails(tenant, storeSetting)}
      cashierName={session.name || "Showroom Staff"}
    />
  );
}
