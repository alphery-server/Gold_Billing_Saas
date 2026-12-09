import type { Metadata } from "next";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { format } from "date-fns";
import OldGoldClient, { OldGoldRecord, CustomerOption, OldGoldStatus } from "./OldGoldClient";

export const metadata: Metadata = {
  title: "Old Gold Operations & Assaying | JewelBill SaaS",
  description:
    "Record scrap gold appraisals, purity testing, melting deductions, exchange credits, and cash purchases.",
};

export default async function OldGoldPage() {
  const { tenantId } = await getActiveTenantContext();

  const [dbRecords, dbCustomers, dbUsers, latest24KRate] = await Promise.all([
    prisma.oldGoldTransaction.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.customer.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, phone: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    }),
    prisma.goldRate.findFirst({
      where: {
        tenantId,
        purity: { name: { contains: "24" } },
      },
      orderBy: { effectiveAt: "desc" },
    }),
  ]);

  const customers: CustomerOption[] = dbCustomers;
  const customerMap = new Map(dbCustomers.map((c) => [c.id, c]));
  const userMap = new Map(dbUsers.map((u) => [u.id, u.name]));
  const currentBuyingRate24K = latest24KRate ? Number(latest24KRate.ratePerGram) : 0;

  const initialRecords: OldGoldRecord[] = dbRecords.map((r) => {
    const c = r.customerId ? customerMap.get(r.customerId) : undefined;
    const notes = r.notes || "";
    const custMatch = notes.match(/Customer:\s*([^·(]+)/);
    const phoneMatch = notes.match(/\(([^)]+)\)/);

    return {
      id: r.id,
      date: format(r.createdAt, "dd MMM yyyy"),
      type: r.type,
      customerId: r.customerId ?? undefined,
      customer: c?.name || (custMatch ? custMatch[1].trim() : "Walk-in Customer"),
      phone: c?.phone || (phoneMatch ? phoneMatch[1].trim() : "—"),
      purity: r.purityName,
      testedFineness: Number(r.testedFineness),
      grossWeight: Number(r.grossWeight),
      deductions: Number(r.stoneWeight),
      netWeight: Number(r.netWeight),
      pureGoldEquiv: Number(r.pureGoldEquivalent),
      buyingRate: Number(r.buyingRate24K),
      valuationAmount: Number(r.valuationAmount),
      linkedInvoice: r.saleId ? `INV-${r.saleId.slice(-6)}` : "",
      status: r.status as OldGoldStatus,
      approvedBy: (r.userId ? userMap.get(r.userId) : undefined) ?? "Appraiser",
      notes: r.notes ?? "",
    };
  });

  return (
    <OldGoldClient
      initialRecords={initialRecords}
      customers={customers}
      currentBuyingRate24K={currentBuyingRate24K}
    />
  );
}
