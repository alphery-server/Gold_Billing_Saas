import type { Metadata } from "next";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { format } from "date-fns";
import ReturnsClient, { ReturnRecord } from "./ReturnsClient";

export const metadata: Metadata = {
  title: "Returns & Exchanges | JewelBill SaaS",
  description:
    "Process sales returns, verify original invoices, issue credit notes, and restore inventory stock balances.",
};

export default async function ReturnsPage() {
  const { session, tenantId } = await getActiveTenantContext();

  let initialReturns: ReturnRecord[] = [];

  if (tenantId) {
    const dbReturns = await prisma.saleReturn.findMany({
      where: { tenantId },
      include: {
        sale: {
          include: {
            customer: true,
            createdBy: { select: { name: true } },
          },
        },
        items: {
          include: {
            saleItem: {
              include: {
                product: {
                  include: { purity: true },
                },
              },
            },
          },
        },
      },
      orderBy: { returnDate: "desc" },
    });

    initialReturns = dbReturns.map((r) => {
      const firstItem = r.items[0]?.saleItem;
      const product = firstItem?.product;
      const totalReturnedWeight = r.items.reduce(
        (sum, ri) => sum + Number(ri.saleItem?.grossWeight ?? 0) * Math.max(1, ri.quantity || 1),
        0
      );
      const baseName = firstItem?.productName || product?.name || "Jewellery Article";

      return {
        id: r.id,
        returnNumber: `RET-${r.id.slice(-6).toUpperCase()}`,
        date: format(r.returnDate, "dd MMM yyyy"),
        type: "RETURN",
        originalInvoice: r.sale.invoiceNumber,
        customer: r.sale.customer?.name || "Walk-in Customer",
        phone: r.sale.customer?.phone || "—",
        returnedItem: r.items.length > 1 ? `${baseName} (+${r.items.length - 1} more)` : baseName,
        returnedSku: firstItem?.barcode || product?.sku || "—",
        returnedWeight: Math.round(totalReturnedWeight * 1000) / 1000,
        returnedPurity: firstItem?.purityName || product?.purity?.name || "22K",
        refundAmount: Number(r.refundAmount),
        refundMethod: r.refundMethod || "CREDIT_NOTE",
        newItem: "",
        newItemValue: 0,
        differenceAmount: -Number(r.refundAmount),
        inspectionNotes: r.reason || "Returned in good condition",
        approvedBy: r.sale.createdBy?.name || "Showroom Staff",
        status: "COMPLETED",
      };
    });
  }

  return <ReturnsClient initialReturns={initialReturns} currentUserName={session.name || "Showroom Staff"} />;
}
