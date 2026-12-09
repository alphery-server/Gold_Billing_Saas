import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";

export const dynamic = "force-dynamic";

export interface GlobalSearchResult {
  id: string;
  type: "PRODUCT" | "CUSTOMER" | "INVOICE" | "ORDER";
  title: string;
  subtitle: string;
  href: string;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();

    if (q.length < 2) {
      return NextResponse.json({ results: [] });
    }

    const { tenantId } = await getActiveTenantContext();

    const [products, customers, sales, orders] = await Promise.all([
      prisma.product.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { sku: { contains: q, mode: "insensitive" } },
            { barcode: { contains: q, mode: "insensitive" } },
            { huid: { contains: q, mode: "insensitive" } },
          ],
        },
        include: { purity: true },
        take: 4,
      }),
      prisma.customer.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { phone: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 4,
      }),
      prisma.sale.findMany({
        where: {
          tenantId,
          OR: [
            { invoiceNumber: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
          ],
        },
        include: { customer: { select: { name: true } } },
        orderBy: { invoiceDate: "desc" },
        take: 4,
      }),
      prisma.order.findMany({
        where: {
          tenantId,
          OR: [
            { orderNumber: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
          ],
        },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 3,
      }),
    ]);

    const results: GlobalSearchResult[] = [
      ...products.map((p) => ({
        id: p.id,
        type: "PRODUCT" as const,
        title: p.name,
        subtitle: `${p.sku} · ${p.purity?.name ?? "Gold"}${p.huid ? ` · HUID ${p.huid}` : ""}`,
        href: "/products",
      })),
      ...customers.map((c) => ({
        id: c.id,
        type: "CUSTOMER" as const,
        title: c.name,
        subtitle: `${c.phone}${c.city ? ` · ${c.city}` : ""}`,
        href: "/customers",
      })),
      ...sales.map((s) => ({
        id: s.id,
        type: "INVOICE" as const,
        title: s.invoiceNumber,
        subtitle: `${s.customer?.name ?? "Walk-in Customer"} · ₹${Number(s.netAmount).toLocaleString("en-IN")}`,
        href: "/invoices",
      })),
      ...orders.map((o) => ({
        id: o.id,
        type: "ORDER" as const,
        title: o.orderNumber,
        subtitle: `${o.customer?.name ?? "Customer"} · ${o.status}`,
        href: "/orders",
      })),
    ];

    return NextResponse.json({ results });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Search failed";
    return NextResponse.json({ results: [], error: message }, { status: 500 });
  }
}
