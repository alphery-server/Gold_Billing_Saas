import type { Metadata } from "next";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { format } from "date-fns";
import InventoryClient, {
  InventoryItem,
  StockMovement,
  StockAdjustmentRecord,
  InventoryReconSummary,
  TxnType,
} from "./InventoryClient";
import { getGoldReconciliationReport } from "@/server/reports/service";

export const metadata: Metadata = {
  title: "Inventory & Stock | JewelBill SaaS",
  description:
    "Complete jewellery stock ledger — view live inventory, track movements, manage adjustments, and reconcile gold weight by purity and branch.",
};

export default async function InventoryPage() {
  const { tenantId } = await getActiveTenantContext();

  const [dbProducts, dbMovements, dbAdjustments, dbBranches, dbRates, dbUsers, reconRows] =
    await Promise.all([
      prisma.product.findMany({
        where: { tenantId, isActive: true },
        include: {
          inventory: true,
          category: true,
          metal: true,
          purity: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.inventoryTransaction.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 150,
      }),
      prisma.stockAdjustment.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.branch.findMany({
        where: { tenantId },
        select: { id: true, name: true, isDefault: true },
        orderBy: { isDefault: "desc" },
      }),
      prisma.goldRate.findMany({
        where: { tenantId },
        include: { purity: true },
        orderBy: { effectiveAt: "desc" },
        take: 60,
      }),
      prisma.user.findMany({
        where: { tenantId },
        select: { id: true, name: true },
      }),
      getGoldReconciliationReport(tenantId),
    ]);

  const productMap = new Map(dbProducts.map((p) => [p.id, p]));
  const branchMap = new Map(dbBranches.map((b) => [b.id, b.name]));
  const userMap = new Map(dbUsers.map((u) => [u.id, u.name]));
  const rate22K = Number(
    dbRates.find((r) => r.purity?.name.includes("22"))?.ratePerGram ?? 0
  );

  const latestMoveByProduct = new Map<string, Date>();
  for (const m of dbMovements) {
    if (!latestMoveByProduct.has(m.productId)) {
      latestMoveByProduct.set(m.productId, m.createdAt);
    }
  }

  const items: InventoryItem[] = dbProducts.map((p) => {
    const qty = p.inventory.reduce((sum, inv) => sum + inv.quantity, 0);
    const gross = Number(p.grossWeight);
    const net = Number(p.netWeight);
    const stone = Number(p.stoneWeight);
    const making = Number(p.makingChargeValue);
    const itemRate = Number(
      dbRates.find((r) => r.purityId === p.purityId)?.ratePerGram ?? rate22K
    );
    const lastTxnDate = latestMoveByProduct.get(p.id);
    const branchId = p.inventory[0]?.branchId || p.branchId || dbBranches[0]?.id;

    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      barcode: p.barcode ?? p.sku,
      huid: p.huid ?? "",
      category: p.category.name,
      metal: p.metal.name,
      purity: p.purity?.name ?? "22K",
      fineness: Number(p.purity?.fineness ?? 0.9166),
      grossWeight: gross,
      stoneWeight: stone,
      netWeight: net,
      quantity: qty,
      status: qty > 0 ? "IN_STOCK" : "SOLD",
      branch: (branchId ? branchMap.get(branchId) : undefined) ?? dbBranches[0]?.name ?? "Main Branch",
      purchaseCost: p.purchaseCost ? Number(p.purchaseCost) : Math.round(net * itemRate),
      currentValue: Math.round(net * itemRate + making * net + Number(p.stoneChargeFixed)),
      lastMovement: lastTxnDate ? format(lastTxnDate, "dd MMM, HH:mm") : "—",
    };
  });

  const movements: StockMovement[] = dbMovements.map((m) => {
    const p = productMap.get(m.productId);
    return {
      id: m.id,
      date: format(m.createdAt, "dd MMM yyyy"),
      time: format(m.createdAt, "HH:mm"),
      type: m.type as TxnType,
      sku: p?.sku ?? "SKU-N/A",
      productName: p?.name ?? "Jewellery Item",
      quantityChange: m.quantityChange,
      weightChange: Number(m.grossWeightChange),
      reference: m.referenceId ?? `TXN-${m.id.slice(-6)}`,
      referenceType: m.referenceType ?? "MOVEMENT",
      notes: m.notes ?? m.reason ?? "",
      user: (m.userId ? userMap.get(m.userId) : undefined) ?? "System",
      branch: branchMap.get(m.branchId) ?? dbBranches[0]?.name ?? "Main Branch",
    };
  });

  const adjustments: StockAdjustmentRecord[] = dbAdjustments.map((a) => {
    const p = productMap.get(a.productId);
    return {
      id: a.id,
      date: format(a.createdAt, "dd MMM yyyy"),
      sku: p?.sku ?? "SKU-N/A",
      productName: p?.name ?? "Jewellery Item",
      reason: a.reason,
      qtyBefore: a.quantityBefore,
      qtyAfter: a.quantityAfter,
      change: a.quantityAfter - a.quantityBefore,
      notes: a.notes ?? "",
      approvedBy: "Manager / Owner",
      status: "APPROVED" as const,
    };
  });

  const reconciliationSummary: InventoryReconSummary = reconRows.reduce(
    (acc, r) => ({
      openingGrams: Math.round((acc.openingGrams + r.openingGrams) * 1000) / 1000,
      purchaseInGrams: Math.round((acc.purchaseInGrams + r.purchaseInGrams) * 1000) / 1000,
      salesOutGrams: Math.round((acc.salesOutGrams + r.salesOutGrams) * 1000) / 1000,
      returnsInGrams: Math.round((acc.returnsInGrams + r.returnsInGrams) * 1000) / 1000,
      expectedClosingGrams: Math.round((acc.expectedClosingGrams + r.expectedClosingGrams) * 1000) / 1000,
    }),
    {
      openingGrams: 0,
      purchaseInGrams: 0,
      salesOutGrams: 0,
      returnsInGrams: 0,
      expectedClosingGrams: 0,
    }
  );

  return (
    <InventoryClient
      initialItems={items}
      initialMovements={movements}
      initialAdjustments={adjustments}
      reconciliationSummary={reconciliationSummary}
      branches={dbBranches}
    />
  );
}
