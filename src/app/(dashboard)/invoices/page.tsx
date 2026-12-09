import type { Metadata } from "next";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";
import { format } from "date-fns";
import InvoicesClient, { InvoiceRecord } from "./InvoicesClient";
import { buildShopDetails } from "@/lib/shop-details";

export const metadata: Metadata = {
  title: "Invoices & Billing History | JewelBill SaaS",
  description:
    "View, search, and print GST compliant jewellery tax invoices, payments, and receipt vouchers.",
};

export default async function InvoicesPage() {
  const { tenantId } = await getActiveTenantContext();

  const [tenant, storeSetting, hardwareAudit, dbSales] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId } }),
    prisma.storeSetting.findUnique({ where: { tenantId } }),
    prisma.auditLog.findFirst({
      where: { tenantId, entity: "HardwareSetting" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.sale.findMany({
      where: { tenantId },
      include: {
        customer: true,
        createdBy: { select: { name: true } },
        items: {
          include: {
            product: { select: { sku: true } },
          },
        },
        payments: true,
      },
      orderBy: { createdAt: "desc" },
      take: 150,
    }),
  ]);

  const initialInvoices: InvoiceRecord[] = dbSales.map((s) => {
    const itemsSummary = s.items.map((i) => i.productName).join(", ");
    const paymentMethod = s.payments[0]?.method || "CASH";
    const customerAddr = s.customer
      ? [s.customer.address, s.customer.city].filter(Boolean).join(", ") || undefined
      : undefined;

    return {
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      date: format(s.createdAt, "dd MMM yyyy, hh:mm a"),
      customer: s.customer?.name || "Walk-in Customer",
      phone: s.customer?.phone || "—",
      customerAddress: customerAddr,
      customerPan: s.customer?.panNumber ?? undefined,
      cashierName: s.createdBy?.name || "Showroom Staff",
      itemsSummary: itemsSummary || "Jewellery Items",
      grossAmount: Number(s.grossAmount),
      discountAmount: Number(s.discountAmount),
      taxableAmount: Number(s.taxableAmount),
      cgstAmount: Number(s.cgstAmount),
      sgstAmount: Number(s.sgstAmount),
      tax: Number(s.totalTaxAmount),
      netAmount: Number(s.netAmount),
      amountPaid: Number(s.amountPaid),
      amountDue: Number(s.amountDue),
      paymentMethod: paymentMethod.replace(/_/g, " "),
      saleStatus: s.status,
      status:
        Number(s.amountDue) === 0
          ? "PAID"
          : Number(s.amountPaid) > 0
            ? "PARTIAL"
            : "PENDING",
      items: s.items.map((i) => ({
        productName: i.productName,
        sku: i.product?.sku || i.barcode || "SKU",
        huid: i.huid ?? undefined,
        purity: i.purityName,
        grossWeight: Number(i.grossWeight),
        netWeight: Number(i.netWeight),
        goldRate: Number(i.goldRatePerGram),
        makingCharge: Number(i.makingCharge),
        quantity: i.quantity,
        itemGrossAmount: Number(i.itemGrossAmount),
        itemNetAmount: Number(i.itemNetAmount),
      })),
    };
  });

  const hardwareValues =
    hardwareAudit?.newValues && typeof hardwareAudit.newValues === "object"
      ? (hardwareAudit.newValues as { termsFooter?: string })
      : {};

  return (
    <InvoicesClient
      initialInvoices={initialInvoices}
      shopDetails={buildShopDetails(tenant, storeSetting)}
      gstRatePercent={Number(storeSetting?.goldGstPercent ?? 3.0)}
      footerTerms={hardwareValues.termsFooter}
    />
  );
}
