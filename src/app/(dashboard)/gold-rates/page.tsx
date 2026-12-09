import type { Metadata } from "next";
import GoldRatesClient, { RateItem, RateHistoryItem } from "./GoldRatesClient";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Gold Rates",
  description: "Live daily gold rates management and historical audit trail.",
};

export default async function GoldRatesPage() {
  const { tenantId } = await getActiveTenantContext();

  const [dbPurities, dbRates, dbMetals] = await Promise.all([
    prisma.purity.findMany({
      where: { tenantId },
      orderBy: { fineness: "desc" },
    }),
    prisma.goldRate.findMany({
      where: { tenantId },
      include: {
        purity: true,
        updatedBy: { select: { name: true } },
      },
      orderBy: { effectiveAt: "desc" },
      take: 100,
    }),
    prisma.metal.findMany({
      where: { tenantId },
    }),
  ]);

  const defaultMetalId = dbMetals[0]?.id || "";

  const availablePurities = dbPurities.map((p) => ({
    id: p.id,
    name: p.name,
    fineness: Number(p.fineness),
    metalId: p.metalId || defaultMetalId,
  }));

  const currentRates: RateItem[] = dbPurities.map((p) => {
    const purityRates = dbRates.filter((r) => r.purityId === p.id);
    const latest = purityRates[0] ? Number(purityRates[0].ratePerGram) : 0;
    const prev = purityRates[1] ? Number(purityRates[1].ratePerGram) : null;
    const change = prev !== null ? Math.round((latest - prev) * 100) / 100 : 0;
    const pct =
      prev !== null && prev > 0
        ? Math.round(((latest - prev) / prev) * 10000) / 100
        : 0;

    return {
      purityId: p.id,
      metalId: p.metalId || defaultMetalId,
      purity: p.name,
      fineness: Number(p.fineness),
      rate: latest,
      change,
      pct,
    };
  });

  // Group history by effectiveAt minute & updater
  const historyMap = new Map<
    string,
    { date: string; time: string; rate24K: number; rate22K: number; updatedBy: string }
  >();

  for (const r of dbRates) {
    const d = new Date(r.effectiveAt);
    const dateStr = new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
    const timeStr = new Intl.DateTimeFormat("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d);
    const batchKey = `${dateStr}-${timeStr}-${r.updatedById ?? "system"}`;

    if (!historyMap.has(batchKey)) {
      historyMap.set(batchKey, {
        date: dateStr,
        time: timeStr,
        rate24K: 0,
        rate22K: 0,
        updatedBy: r.updatedBy?.name || "System",
      });
    }

    const entry = historyMap.get(batchKey)!;
    if (r.purity?.name.includes("24") && entry.rate24K === 0) {
      entry.rate24K = Number(r.ratePerGram);
    } else if (r.purity?.name.includes("22") && entry.rate22K === 0) {
      entry.rate22K = Number(r.ratePerGram);
    }
  }

  const history: RateHistoryItem[] = Array.from(historyMap.values())
    .map((val) => ({
      date: val.date,
      rate24K: val.rate24K,
      rate22K: val.rate22K,
      updatedBy: val.updatedBy,
      time: val.time,
    }))
    .slice(0, 15);

  return (
    <GoldRatesClient
      currentRates={currentRates}
      history={history}
      availablePurities={availablePurities}
    />
  );
}
