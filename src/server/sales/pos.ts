import { SaleStatus, PaymentMethod, InvTxnType, OldGoldStatus, EstimateStatus } from "@prisma/client";
import prisma from "../../lib/prisma.ts";
import { calculatePricing } from "../../lib/pricing.ts";
import type { ProductPricingInput } from "../../lib/pricing.ts";
import { postJournalEntry } from "../accounting/journal.ts";
import { recordInventoryMovement } from "../inventory/ledger.ts";

export interface SaleLineItemInput {
  productId: string;
  quantity: number;
  customRatePerGram?: number;
  customMakingCharge?: number;
  discountAmount?: number;
}

export interface SalePaymentInput {
  method: PaymentMethod;
  amount: number;
  reference?: string;
}

export interface FinalizeSaleInput {
  tenantId: string;
  branchId: string;
  userId: string;
  customerId?: string;
  customerPan?: string;
  estimateId?: string;
  items: SaleLineItemInput[];
  payments: SalePaymentInput[];
  advanceAdjustedAmount?: number;
  advanceId?: string;
  oldGoldAdjustedAmount?: number;
  oldGoldTxnId?: string;
  notes?: string;
}

/**
 * Execute atomic POS Sale Finalization inside a single Prisma $transaction.
 * If ANY step fails, ALL mutations are rolled back.
 */
export async function finalizeSale(input: FinalizeSaleInput) {
  const {
    tenantId,
    branchId,
    userId,
    customerId,
    customerPan,
    estimateId,
    items,
    payments,
    advanceAdjustedAmount = 0,
    advanceId,
    oldGoldAdjustedAmount = 0,
    oldGoldTxnId,
    notes,
  } = input;

  if (!items || items.length === 0) {
    throw new Error("SALE_VALIDATION_ERROR: Cannot finalize a bill with zero items.");
  }

  return await prisma.$transaction(async (tx) => {
    const storeSetting = await tx.storeSetting.findUnique({
      where: { tenantId },
    });

    const configuredPrefix = storeSetting?.invoicePrefix || "INV-2026-";
    const goldGstPct = Number(storeSetting?.goldGstPercent ?? 3.0);
    const halfGstPct = Math.round((goldGstPct / 2) * 100) / 100;
    const allowNegativeStock = storeSetting?.allowNegativeStock ?? false;

    // 1. Resolve and increment sequential invoice number atomically
    const invoiceSeq = await tx.invoiceSequence.upsert({
      where: { tenantId },
      update: {
        lastNumber: { increment: 1 },
      },
      create: {
        tenantId,
        prefix: configuredPrefix,
        lastNumber: 1,
      },
    });

    const activePrefix = storeSetting?.invoicePrefix || invoiceSeq.prefix;
    const invoiceNumber = `${activePrefix}${String(invoiceSeq.lastNumber).padStart(4, "0")}`;

    // 2. Resolve Active Gold Rates for this Tenant
    const activeRates = await tx.goldRate.findMany({
      where: { tenantId },
      orderBy: { effectiveAt: "desc" },
      distinct: ["purityId"],
    });

    const rateMap = new Map<string, number>();
    const rateSnapshot: Record<string, number> = {};

    for (const r of activeRates) {
      rateMap.set(r.purityId, Number(r.ratePerGram));
      rateSnapshot[r.purityId] = Number(r.ratePerGram);
    }

    // 3. Validate and price each line item using authoritative pricing engine
    let totalGrossAmount = 0;
    let totalDiscountAmount = 0;
    let totalTaxableAmount = 0;
    let totalCgstAmount = 0;
    let totalSgstAmount = 0;
    let totalTaxAmount = 0;
    let totalNetAmount = 0;
    let totalGoldWeightSold = 0;

    const preparedItems = [];

    for (const itemInput of items) {
      if (itemInput.quantity <= 0) {
        throw new Error("SALE_VALIDATION_ERROR: Quantity must be greater than zero.");
      }

      const product = await tx.product.findUnique({
        where: { id: itemInput.productId },
        include: {
          category: true,
          metal: true,
          purity: true,
        },
      });

      if (!product || product.tenantId !== tenantId) {
        throw new Error(`PRODUCT_NOT_FOUND: Product ${itemInput.productId} not found for tenant.`);
      }

      // 4. Validate real stock availability (never fabricate synthetic stock)
      const inventory = await tx.inventory.findUnique({
        where: {
          tenantId_branchId_productId: {
            tenantId,
            branchId,
            productId: product.id,
          },
        },
      });

      const currentStock = inventory?.quantity ?? 0;
      if (!allowNegativeStock && currentStock < itemInput.quantity) {
        throw new Error(
          `INSUFFICIENT_STOCK: "${product.name}" has ${currentStock} in stock (requested ${itemInput.quantity}).`
        );
      }

      // 5. Determine active gold rate
      const activeRate = itemInput.customRatePerGram ?? rateMap.get(product.purityId);
      if (!activeRate || activeRate <= 0) {
        throw new Error(`GOLD_RATE_MISSING: No active gold rate configured for ${product.purity?.name ?? "product purity"}.`);
      }

      // 6. Execute authoritative pricing engine (pricing.ts)
      const unitDiscount = Math.round(((itemInput.discountAmount ?? 0) + Number.EPSILON) * 100) / 100;
      const pricingInput: ProductPricingInput = {
        grossWeight: Number(product.grossWeight),
        stoneWeight: Number(product.stoneWeight),
        wastageType: product.wastageType,
        wastageValue: Number(product.wastageValue),
        goldRatePerGram: activeRate,
        makingChargeType: product.makingChargeType,
        makingChargeValue: itemInput.customMakingCharge ?? Number(product.makingChargeValue),
        stoneChargeFixed: Number(product.stoneChargeFixed),
        discountType: "AMOUNT",
        discountValue: unitDiscount,
        cgstPercent: halfGstPct,
        sgstPercent: halfGstPct,
        igstPercent: 0,
        roundToNearest: 1,
      };

      const pricing = calculatePricing(pricingInput);

      totalGrossAmount += pricing.grossAmount * itemInput.quantity;
      totalDiscountAmount += pricing.discountAmount * itemInput.quantity;
      totalTaxableAmount += pricing.taxableAmount * itemInput.quantity;
      totalCgstAmount += pricing.cgstAmount * itemInput.quantity;
      totalSgstAmount += pricing.sgstAmount * itemInput.quantity;
      totalTaxAmount += pricing.totalTaxAmount * itemInput.quantity;
      totalNetAmount += pricing.roundedAmount * itemInput.quantity;
      totalGoldWeightSold += Number(product.grossWeight) * itemInput.quantity;

      preparedItems.push({
        product,
        pricing,
        quantity: itemInput.quantity,
        activeRate,
      });
    }

    // 7. Persist customer PAN if captured at billing counter
    if (customerId && customerPan && customerPan.trim().length === 10) {
      await tx.customer.updateMany({
        where: { id: customerId, tenantId },
        data: { panNumber: customerPan.trim().toUpperCase() },
      });
    }

    // 8. Verify and allocate payments & adjustments strictly up to net bill total
    const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
    totalGrossAmount = round2(totalGrossAmount);
    totalDiscountAmount = round2(totalDiscountAmount);
    totalTaxableAmount = round2(totalTaxableAmount);
    totalCgstAmount = round2(totalCgstAmount);
    totalSgstAmount = round2(totalSgstAmount);
    totalTaxAmount = round2(totalTaxAmount);
    totalNetAmount = round2(totalNetAmount);

    const appliedAdvance = Math.min(totalNetAmount, Math.max(0, round2(advanceAdjustedAmount)));
    const appliedOldGold = Math.min(
      round2(totalNetAmount - appliedAdvance),
      Math.max(0, round2(oldGoldAdjustedAmount))
    );
    let remainingPayable = Math.max(0, round2(totalNetAmount - appliedAdvance - appliedOldGold));

    const appliedPayments: SalePaymentInput[] = [];
    for (const pay of payments) {
      const rawAmt = Math.max(0, round2(pay.amount || 0));
      if (rawAmt <= 0 || remainingPayable <= 0) continue;
      const alloc = Math.min(remainingPayable, rawAmt);
      appliedPayments.push({
        method: pay.method,
        amount: alloc,
        reference: pay.reference,
      });
      remainingPayable = Math.max(0, round2(remainingPayable - alloc));
    }

    const totalPaymentsApplied = round2(
      appliedPayments.reduce((acc, p) => acc + p.amount, 0)
    );
    const totalSettled = round2(totalPaymentsApplied + appliedAdvance + appliedOldGold);
    const amountDue = Math.max(0, round2(totalNetAmount - totalSettled));

    // 9. Create Sale record
    const sale = await tx.sale.create({
      data: {
        tenantId,
        branchId,
        customerId,
        invoiceNumber,
        invoiceDate: new Date(),
        goldRateSnapshot: rateSnapshot,
        grossAmount: totalGrossAmount,
        discountAmount: totalDiscountAmount,
        taxableAmount: totalTaxableAmount,
        cgstAmount: totalCgstAmount,
        sgstAmount: totalSgstAmount,
        igstAmount: 0,
        totalTaxAmount: totalTaxAmount,
        netAmount: totalNetAmount,
        advanceAdjusted: appliedAdvance,
        oldGoldAdjusted: appliedOldGold,
        amountPaid: totalSettled,
        amountDue,
        status: SaleStatus.COMPLETED,
        notes,
        createdById: userId,
      },
    });

    // 10. Create SaleItem records & Inventory SALE_OUT movements
    for (const prep of preparedItems) {
      const { product, pricing, quantity, activeRate } = prep;

      await tx.saleItem.create({
        data: {
          saleId: sale.id,
          productId: product.id,
          productName: product.name,
          huid: product.huid,
          barcode: product.barcode,
          categoryName: product.category.name,
          metalName: product.metal.name,
          purityName: product.purity.name,
          grossWeight: pricing.grossWeight,
          stoneWeight: pricing.stoneWeight,
          netWeight: pricing.netGoldWeight,
          wastageGrams: pricing.wastageGrams,
          goldRatePerGram: activeRate,
          goldValue: pricing.goldValue,
          wastageValue: pricing.wastageValue,
          makingCharge: pricing.makingCharge,
          stoneCharge: pricing.stoneCharge,
          itemGrossAmount: pricing.grossAmount,
          discountAmount: pricing.discountAmount,
          itemNetAmount: pricing.roundedAmount,
          quantity,
        },
      });

      await recordInventoryMovement(
        {
          tenantId,
          branchId,
          productId: product.id,
          type: InvTxnType.SALE_OUT,
          quantityChange: -quantity,
          grossWeightChange: -(pricing.grossWeight * quantity),
          stoneWeightChange: -(pricing.stoneWeight * quantity),
          netWeightChange: -(pricing.netGoldWeight * quantity),
          purityName: product.purity.name,
          purityFineness: Number(product.purity.fineness),
          referenceId: sale.id,
          referenceType: "SALE",
          reason: `POS Invoiced on ${invoiceNumber}`,
          userId,
        },
        tx
      );
    }

    // 11. Record SalePayment records (bounded strictly to invoice payable)
    for (const pay of appliedPayments) {
      if (pay.amount > 0) {
        await tx.salePayment.create({
          data: {
            saleId: sale.id,
            method: pay.method,
            amount: pay.amount,
            reference: pay.reference,
          },
        });
      }
    }

    // 12. Mark advance adjusted if applied
    if (advanceId && appliedAdvance > 0) {
      await tx.advance.update({
        where: { id: advanceId },
        data: { isAdjusted: true },
      });
    }

    // 13. Link Old Gold Transaction if exchange credit applied
    if (oldGoldTxnId && appliedOldGold > 0) {
      await tx.oldGoldTransaction.update({
        where: { id: oldGoldTxnId },
        data: { saleId: sale.id, status: OldGoldStatus.SETTLED },
      });
    }

    // 14. Mark converted estimate if billed from an estimate
    if (estimateId) {
      await tx.estimate.updateMany({
        where: { id: estimateId, tenantId },
        data: { status: EstimateStatus.CONVERTED },
      });
    }

    // 15. Double-entry balanced Accounting Journal Entry
    const accounts = await tx.account.findMany({
      where: { tenantId },
    });

    const cashAcc = accounts.find((a) => a.code === "1010");
    const bankAcc = accounts.find((a) => a.code === "1020" || a.code === "1025") ?? cashAcc;
    const arAcc = accounts.find((a) => a.code === "1030") ?? cashAcc;
    const bullionAcc = accounts.find((a) => a.code === "1050") ?? cashAcc;
    const advLiabilityAcc = accounts.find((a) => a.code === "2020") ?? cashAcc;
    const revenueAcc = accounts.find((a) => a.code === "4010");
    const gstAcc = accounts.find((a) => a.code === "2031");

    if (cashAcc && revenueAcc && totalNetAmount > 0) {
      const journalLines = [];

      const cashReceived = round2(
        appliedPayments
          .filter((p) => p.method === PaymentMethod.CASH)
          .reduce((sum, p) => sum + p.amount, 0)
      );

      const digitalReceived = round2(
        appliedPayments
          .filter((p) => p.method !== PaymentMethod.CASH)
          .reduce((sum, p) => sum + p.amount, 0)
      );

      if (cashReceived > 0) {
        journalLines.push({ accountId: cashAcc.id, debit: cashReceived, credit: 0 });
      }
      if (digitalReceived > 0 && bankAcc) {
        journalLines.push({ accountId: bankAcc.id, debit: digitalReceived, credit: 0 });
      }
      if (appliedAdvance > 0 && advLiabilityAcc) {
        journalLines.push({ accountId: advLiabilityAcc.id, debit: appliedAdvance, credit: 0 });
      }
      if (appliedOldGold > 0 && bullionAcc) {
        journalLines.push({ accountId: bullionAcc.id, debit: appliedOldGold, credit: 0 });
      }
      if (amountDue > 0 && arAcc) {
        journalLines.push({ accountId: arAcc.id, debit: amountDue, credit: 0 });
      }

      const totalDebitsPlanned = round2(
        journalLines.reduce((sum, line) => sum + line.debit, 0)
      );
      const taxPart = gstAcc ? Math.min(totalDebitsPlanned, totalTaxAmount) : 0;
      const salesPart = round2(totalDebitsPlanned - taxPart);

      journalLines.push({ accountId: revenueAcc.id, debit: 0, credit: salesPart });
      if (gstAcc && taxPart > 0) {
        journalLines.push({ accountId: gstAcc.id, debit: 0, credit: taxPart });
      }

      if (journalLines.length >= 2) {
        await postJournalEntry(
          {
            tenantId,
            description: `Sales Invoice ${invoiceNumber}`,
            referenceId: sale.id,
            referenceType: "SALE",
            lines: journalLines,
          },
          tx
        );
      }
    }

    // 16. Record Audit Log
    await tx.auditLog.create({
      data: {
        tenantId,
        userId,
        action: "CREATE",
        entity: "Sale",
        entityId: sale.id,
        newValues: {
          invoiceNumber,
          netAmount: totalNetAmount,
          itemsCount: preparedItems.length,
          goldWeightSold: totalGoldWeightSold,
        },
      },
    });

    return {
      sale,
      invoiceNumber,
      totalNetAmount,
      totalGoldWeightSold,
      amountDue,
      preparedItems,
    };
  });
}
