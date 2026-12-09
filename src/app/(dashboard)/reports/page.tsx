import type { Metadata } from "next";
import ReportsClient, {
  GoldReconciliationRow,
  SalesReportRow,
  InventoryCategoryValuation,
} from "./ReportsClient";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import {
  getGoldReconciliationReport,
  getProfitAndLossReport,
} from "@/server/reports/service";

export const metadata: Metadata = {
  title: "Reports & Audits",
  description: "Gold weight reconciliation, GST filings, inventory valuation & shift P&L.",
};

function resolveDateWindow(range: string): { startDate?: Date; endDate?: Date } {
  const now = new Date();
  switch (range) {
    case "TODAY": {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      return { startDate: start, endDate: now };
    }
    case "CURRENT_WEEK": {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const dayOfWeek = (now.getDay() + 6) % 7; // Monday = 0
      start.setDate(start.getDate() - dayOfWeek);
      return { startDate: start, endDate: now };
    }
    case "MONTH_TO_DATE": {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { startDate: start, endDate: now };
    }
    case "FY2026_27": {
      const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      const start = new Date(fyStartYear, 3, 1, 0, 0, 0, 0);
      return { startDate: start, endDate: now };
    }
    default:
      return {};
  }
}

function computeObservationDays(
  startDate: Date | undefined,
  sales: { invoiceDate: Date }[]
): number {
  const nowMs = Date.now();
  const earliestSaleMs = sales.length > 0
    ? Math.min(...sales.map((s) => new Date(s.invoiceDate).getTime()))
    : nowMs;
  const effectiveStartMs = startDate ? startDate.getTime() : earliestSaleMs;
  return Math.max(1, Math.ceil((nowMs - effectiveStartMs) / (1000 * 60 * 60 * 24)));
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; range?: string }>;
}) {
  const { tenantId } = await getActiveTenantContext();
  const resolvedParams = await searchParams;

  const selectedBranch = resolvedParams.branch && resolvedParams.branch !== "ALL"
    ? resolvedParams.branch
    : "ALL";
  const selectedRange = resolvedParams.range || "ALL";
  const { startDate, endDate } = resolveDateWindow(selectedRange);

  const dateFilter = {
    ...(startDate && { gte: startDate }),
    ...(endDate && { lte: endDate }),
  };

  const [
    tenant,
    dbBranches,
    dbPurities,
    reconResults,
    latestAudit,
    sales,
    expenses,
    plReport,
    categories,
    products,
    latestShift,
    dbRates,
    storeSetting,
  ] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, gstin: true },
    }),
    prisma.branch.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true },
    }),
    prisma.purity.findMany({
      where: { tenantId },
      orderBy: { fineness: "desc" },
    }),
    getGoldReconciliationReport(tenantId, startDate, endDate, selectedBranch),
    prisma.auditLog.findFirst({
      where: {
        tenantId,
        action: "PHYSICAL_STOCK_AUDIT",
        entity: "GoldReconciliation",
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.sale.findMany({
      where: {
        tenantId,
        ...(selectedBranch !== "ALL" && { branchId: selectedBranch }),
        ...(Object.keys(dateFilter).length > 0 && { invoiceDate: dateFilter }),
      },
      include: {
        customer: { select: { panNumber: true } },
        items: {
          include: {
            product: { select: { categoryId: true } },
          },
        },
        payments: true,
      },
      orderBy: { invoiceDate: "desc" },
    }),
    prisma.expense.findMany({
      where: {
        tenantId,
        ...(Object.keys(dateFilter).length > 0 && { expenseDate: dateFilter }),
      },
      orderBy: { expenseDate: "desc" },
    }),
    getProfitAndLossReport(tenantId, startDate, endDate, selectedBranch),
    prisma.productCategory.findMany({
      where: { tenantId, isActive: true },
    }),
    prisma.product.findMany({
      where: { tenantId, isActive: true },
      include: { inventory: true },
    }),
    prisma.shift.findFirst({
      where: {
        tenantId,
        ...(selectedBranch !== "ALL" && { branchId: selectedBranch }),
      },
      include: { user: true },
      orderBy: { openedAt: "desc" },
    }),
    prisma.goldRate.findMany({
      where: { tenantId },
      include: { purity: true },
      orderBy: { effectiveAt: "desc" },
    }),
    prisma.storeSetting.findFirst({
      where: { tenantId },
    }),
  ]);

  const rate22K = Number(dbRates.find((r) => r.purity?.name.includes("22"))?.ratePerGram ?? 6120);
  const rateByPurityId = new Map<string, number>();
  for (const r of dbRates) {
    if (!rateByPurityId.has(r.purityId)) {
      rateByPurityId.set(r.purityId, Number(r.ratePerGram));
    }
  }

  const auditCounts: Record<string, number> =
    latestAudit?.newValues && typeof latestAudit.newValues === "object" && !Array.isArray(latestAudit.newValues)
      ? (latestAudit.newValues as Record<string, number>)
      : {};

  // 1. Build Gold Reconciliation rows
  const goldReconciliationData: GoldReconciliationRow[] = [];
  const reconPurityMap = new Map(reconResults.map((r) => [r.purity, r]));

  const basePurities = dbPurities.length > 0 ? dbPurities : [
    { name: "24K Fine Gold (999)", fineness: 0.999 },
    { name: "22K Hallmarked (916)", fineness: 0.916 },
    { name: "18K Diamond Jewellery (750)", fineness: 0.750 },
    { name: "14K Fashion Gold (585)", fineness: 0.585 },
  ];

  for (const p of basePurities) {
    const recon = reconPurityMap.get(p.name);
    const opening = recon?.openingGrams ?? 0;
    const purch = recon?.purchaseInGrams ?? 0;
    const og = recon?.oldGoldInGrams ?? 0;
    const salesOut = recon?.salesOutGrams ?? 0;
    const ret = recon?.returnsInGrams ?? 0;
    const karigar = recon?.karigarIssueGrams ?? 0;
    const adj = recon?.adjustmentGrams ?? 0;
    const expected = recon?.expectedClosingGrams ?? Math.round((opening + purch + og + ret - salesOut - karigar + adj) * 1000) / 1000;
    const recordedPhysical = auditCounts[p.name];
    const physical = typeof recordedPhysical === "number" ? Number(recordedPhysical) : expected;
    const variance = Math.round((physical - expected) * 1000) / 1000;

    goldReconciliationData.push({
      purity: p.name,
      fineness: Number(p.fineness),
      openingGrams: opening,
      purchaseInGrams: purch,
      oldGoldInGrams: og,
      salesOutGrams: salesOut,
      returnsInGrams: ret,
      karigarIssueGrams: karigar,
      adjustmentGrams: adj,
      expectedClosingGrams: expected,
      physicalCountGrams: physical,
      varianceGrams: variance,
      status: Math.abs(variance) < 0.005 ? "MATCHED" : variance > 0 ? "EXCESS" : "SHORTAGE",
    });
  }

  // 2. Build Daily Sales Report rows & category sales counts for turnover calculation
  const salesByDateMap = new Map<string, SalesReportRow>();
  const soldQtyByCategory = new Map<string, number>();

  for (const s of sales) {
    const dateStr = new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(s.invoiceDate));

    if (!salesByDateMap.has(dateStr)) {
      salesByDateMap.set(dateStr, {
        date: dateStr,
        invoiceCount: 0,
        grossWeight: 0,
        goldValue: 0,
        makingCharges: 0,
        gstAmount: 0,
        totalSales: 0,
        cashAmount: 0,
        digitalAmount: 0,
        exchangeCredit: 0,
      });
    }

    const row = salesByDateMap.get(dateStr)!;
    row.invoiceCount += 1;
    row.totalSales += Number(s.netAmount);
    row.gstAmount += Number(s.totalTaxAmount);
    row.exchangeCredit += Number(s.oldGoldAdjusted ?? 0);

    for (const item of s.items) {
      row.grossWeight += Number(item.grossWeight);
      row.goldValue += Number(item.goldValue);
      row.makingCharges += Number(item.makingCharge);

      const catId = item.product?.categoryId;
      if (catId) {
        soldQtyByCategory.set(catId, (soldQtyByCategory.get(catId) ?? 0) + (item.quantity || 1));
      }
    }

    for (const p of s.payments) {
      if (p.method === "CASH") {
        row.cashAmount += Number(p.amount);
      } else {
        row.digitalAmount += Number(p.amount);
      }
    }
  }

  const salesReportData = Array.from(salesByDateMap.values()).slice(0, 30);

  // Compute observation period in days for real turnover calculation
  const observationDays = computeObservationDays(startDate, sales);

  // 3. Build Inventory Category Valuation rows using per-purity GoldRate + real HUID coverage
  let totalValuation = 0;
  let stockedSkus = 0;
  let huidMappedSkus = 0;

  const catValMap = new Map<string, { itemCount: number; gross: number; net: number; val: number }>();
  for (const c of categories) {
    catValMap.set(c.id, { itemCount: 0, gross: 0, net: 0, val: 0 });
  }

  for (const prod of products) {
    const filteredInv = selectedBranch === "ALL"
      ? prod.inventory
      : prod.inventory.filter((inv) => inv.branchId === selectedBranch);
    const qty = filteredInv.reduce((sum, inv) => sum + inv.quantity, 0);

    if (qty > 0) {
      stockedSkus += 1;
      if (prod.huid && prod.huid.trim().length > 0) {
        huidMappedSkus += 1;
      }
    }

    if (!catValMap.has(prod.categoryId)) {
      catValMap.set(prod.categoryId, { itemCount: 0, gross: 0, net: 0, val: 0 });
    }
    const cat = catValMap.get(prod.categoryId)!;
    cat.itemCount += qty;
    cat.gross += Number(prod.grossWeight) * qty;
    cat.net += Number(prod.netWeight) * qty;

    const purityRate = rateByPurityId.get(prod.purityId) ?? rate22K;
    const prodVal = (Number(prod.netWeight) * purityRate + Number(prod.stoneChargeFixed)) * qty;
    cat.val += prodVal;
    totalValuation += prodVal;
  }

  const inventoryValuationData: InventoryCategoryValuation[] = categories.map((c) => {
    const data = catValMap.get(c.id) ?? { itemCount: 0, gross: 0, net: 0, val: 0 };
    const share = totalValuation > 0 ? Math.round((data.val / totalValuation) * 1000) / 10 : 0;
    const soldQty = soldQtyByCategory.get(c.id) ?? 0;
    const turnoverDays = soldQty > 0 && data.itemCount > 0
      ? Math.max(1, Math.round((data.itemCount / soldQty) * observationDays))
      : null;

    let status: "FAST" | "OPTIMAL" | "SLOW" = "SLOW";
    if (soldQty > 0 && turnoverDays !== null) {
      status = turnoverDays <= 21 ? "FAST" : turnoverDays <= 45 ? "OPTIMAL" : "SLOW";
    } else if (data.itemCount === 0 && soldQty > 0) {
      status = "FAST";
    }

    return {
      category: c.name,
      itemCount: data.itemCount,
      grossWeightGrams: Math.round(data.gross * 100) / 100,
      netWeightGrams: Math.round(data.net * 100) / 100,
      valuationAmount: Math.round(data.val),
      sharePercent: share,
      turnoverDays,
      status,
    };
  });

  // 4. GST Summary (actual taxableAmount + real CASH PAN threshold check)
  const panLimit = Number(storeSetting?.cashPanLimit ?? 200000);
  const gstRatePercent = Number(storeSetting?.goldGstPercent ?? 3);
  let totalTaxableValue = 0;
  let totalTax = 0;
  let panCompliantCount = 0;
  let panThresholdVerifiedCount = 0;
  let panThresholdMissingCount = 0;

  for (const s of sales) {
    totalTaxableValue += Number(s.taxableAmount);
    totalTax += Number(s.totalTaxAmount);
    const cashPaid = s.payments
      .filter((p) => p.method === "CASH")
      .reduce((acc, p) => acc + Number(p.amount), 0);

    if (cashPaid >= panLimit) {
      if (s.customer?.panNumber && s.customer.panNumber.trim().length >= 10) {
        panThresholdVerifiedCount += 1;
      } else {
        panThresholdMissingCount += 1;
      }
    } else {
      panCompliantCount += 1;
    }
  }

  const halfTax = Math.round((totalTax / 2) * 100) / 100;
  const now = new Date();
  const gstPeriod = `${String(now.getMonth() + 1).padStart(2, "0")}${now.getFullYear()}`;

  // 5. Shift Close Data scoped strictly to latestShift window
  let shiftCashSales = 0;
  let shiftOldGoldOutflow = 0;
  let shiftCashExpenses = 0;
  let openingFloat = 0;
  let expectedShiftCash = 0;
  let actualShiftCash = 0;

  if (latestShift) {
    const shiftStart = latestShift.openedAt;
    const shiftEnd = latestShift.closedAt ?? new Date();

    const [cashSalesAgg, cashOldGoldAgg, cashExpAgg] = await Promise.all([
      prisma.salePayment.aggregate({
        _sum: { amount: true },
        where: {
          method: "CASH",
          sale: {
            tenantId,
            branchId: latestShift.branchId,
            invoiceDate: { gte: shiftStart, lte: shiftEnd },
          },
        },
      }),
      prisma.oldGoldTransaction.aggregate({
        _sum: { valuationAmount: true },
        where: {
          tenantId,
          branchId: latestShift.branchId,
          type: "CASH_PURCHASE",
          createdAt: { gte: shiftStart, lte: shiftEnd },
        },
      }),
      prisma.expense.aggregate({
        _sum: { amount: true },
        where: {
          tenantId,
          method: "CASH",
          expenseDate: { gte: shiftStart, lte: shiftEnd },
        },
      }),
    ]);

    openingFloat = Number(latestShift.openingCash);
    shiftCashSales = Number(cashSalesAgg._sum.amount ?? 0);
    shiftOldGoldOutflow = Number(cashOldGoldAgg._sum.valuationAmount ?? 0);
    shiftCashExpenses = Number(cashExpAgg._sum.amount ?? 0);

    expectedShiftCash = latestShift.isLocked && latestShift.expectedCash != null
      ? Number(latestShift.expectedCash)
      : Math.round((openingFloat + shiftCashSales - shiftOldGoldOutflow - shiftCashExpenses) * 100) / 100;

    actualShiftCash = latestShift.isLocked && latestShift.actualCash != null
      ? Number(latestShift.actualCash)
      : expectedShiftCash;
  } else {
    void expenses; // Period expenses already included in plReport
  }

  const shiftData = {
    shiftId: latestShift?.id ?? null,
    shiftNumber: latestShift?.shiftNumber ?? 0,
    isLocked: latestShift?.isLocked ?? true,
    cashierName: latestShift?.user?.name ?? "No Active Cashier",
    openingCash: openingFloat,
    cashInflow: shiftCashSales,
    oldGoldOutflow: shiftOldGoldOutflow,
    expenseOutflow: shiftCashExpenses,
    expectedCash: expectedShiftCash,
    actualCash: actualShiftCash,
    variance: Math.round((actualShiftCash - expectedShiftCash) * 100) / 100,
    status: !latestShift
      ? "No Shift Opened"
      : latestShift.isLocked
        ? "Shift Balanced & Locked"
        : "Active Shift Open",
  };

  return (
    <ReportsClient
      goldReconciliationData={goldReconciliationData}
      salesReportData={salesReportData}
      inventoryValuationData={inventoryValuationData}
      plData={plReport}
      shiftData={shiftData}
      gstData={{
        taxableValue: Math.round(totalTaxableValue * 100) / 100,
        cgst: halfTax,
        sgst: halfTax,
        totalTax: Math.round(totalTax * 100) / 100,
        gstRatePercent,
        panLimit,
        panCompliantCount,
        panThresholdVerifiedCount,
        panThresholdMissingCount,
        tenantGstin: tenant?.gstin || "",
        gstPeriod,
        huidMappedCount: huidMappedSkus,
        huidTotalCount: stockedSkus,
      }}
      branches={dbBranches}
      selectedBranch={selectedBranch}
      selectedRange={selectedRange}
      storeName={tenant?.name || "Showroom"}
      lastAuditAt={latestAudit?.createdAt ? latestAudit.createdAt.toISOString() : null}
    />
  );
}
