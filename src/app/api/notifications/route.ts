import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";

export const dynamic = "force-dynamic";

export interface LiveNotification {
  id: string;
  kind: "LOW_STOCK" | "ORDER_READY" | "PAYMENT_DUE";
  title: string;
  detail: string;
  href: string;
}

export async function GET() {
  try {
    const { tenantId } = await getActiveTenantContext();

    const [products, readyOrders, dueSales] = await Promise.all([
      prisma.product.findMany({
        where: { tenantId, isActive: true },
        include: { inventory: true },
        orderBy: { name: "asc" },
      }),
      prisma.order.findMany({
        where: {
          tenantId,
          status: { in: ["PENDING", "IN_PROGRESS", "READY"] },
        },
        include: { customer: { select: { name: true } } },
        orderBy: { expectedDate: "asc" },
        take: 4,
      }),
      prisma.sale.findMany({
        where: {
          tenantId,
          amountDue: { gt: 0 },
        },
        include: { customer: { select: { name: true } } },
        orderBy: { invoiceDate: "desc" },
        take: 4,
      }),
    ]);

    const notifications: LiveNotification[] = [];

    for (const p of products) {
      const qty = p.inventory.reduce((sum, inv) => sum + inv.quantity, 0);
      if (qty <= 2) {
        notifications.push({
          id: `stock-${p.id}`,
          kind: "LOW_STOCK",
          title: qty === 0 ? `Out of stock: ${p.name}` : `Low stock (${qty} left): ${p.name}`,
          detail: `SKU ${p.sku}`,
          href: "/inventory",
        });
        if (notifications.length >= 4) break;
      }
    }

    for (const o of readyOrders) {
      notifications.push({
        id: `order-${o.id}`,
        kind: "ORDER_READY",
        title: `Order ${o.orderNumber} (${o.status.replace(/_/g, " ")})`,
        detail: o.customer?.name ?? "Customer order",
        href: "/orders",
      });
    }

    for (const s of dueSales) {
      notifications.push({
        id: `due-${s.id}`,
        kind: "PAYMENT_DUE",
        title: `Due on ${s.invoiceNumber}: ₹${Number(s.amountDue).toLocaleString("en-IN")}`,
        detail: s.customer?.name ?? "Walk-in Customer",
        href: "/invoices",
      });
    }

    return NextResponse.json({
      count: notifications.length,
      items: notifications.slice(0, 8),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load notifications";
    return NextResponse.json({ count: 0, items: [], error: message }, { status: 500 });
  }
}
