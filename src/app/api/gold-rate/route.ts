import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getActiveTenantContext } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { tenantId } = await getActiveTenantContext();

    const [purities, recentRates] = await Promise.all([
      prisma.purity.findMany({
        where: { tenantId },
        orderBy: { fineness: "desc" },
      }),
      prisma.goldRate.findMany({
        where: { tenantId },
        include: { purity: true },
        orderBy: { effectiveAt: "desc" },
        take: 60,
      }),
    ]);

    const latestByPurityId: Record<string, number> = {};
    const ratesByPurityName: Record<string, number> = {};

    for (const purity of purities) {
      const latest = recentRates.find((r) => r.purityId === purity.id);
      if (latest) {
        const val = Number(latest.ratePerGram);
        latestByPurityId[purity.id] = val;
        ratesByPurityName[purity.name] = val;
      }
    }

    const rates22K = recentRates.filter((r) =>
      r.purity?.name?.toUpperCase().includes("22")
    );
    const rates24K = recentRates.filter((r) =>
      r.purity?.name?.toUpperCase().includes("24")
    );
    const rates18K = recentRates.filter((r) =>
      r.purity?.name?.toUpperCase().includes("18")
    );

    const rate22K = rates22K[0]
      ? Number(rates22K[0].ratePerGram)
      : recentRates[0]
        ? Number(recentRates[0].ratePerGram)
        : 0;
    const rate24K = rates24K[0] ? Number(rates24K[0].ratePerGram) : 0;
    const rate18K = rates18K[0] ? Number(rates18K[0].ratePerGram) : 0;

    const previous22K = rates22K[1] ? Number(rates22K[1].ratePerGram) : null;
    let pct = 0;
    if (previous22K && previous22K > 0 && rate22K > 0) {
      pct = Math.round(((rate22K - previous22K) / previous22K) * 10000) / 100;
    }

    const changeDirection = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
    const changePercent = `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;

    const history22K = rates22K
      .slice(0, 10)
      .reverse()
      .map((r) => ({
        time: new Intl.DateTimeFormat("en-IN", {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).format(new Date(r.effectiveAt)),
        rate: Number(r.ratePerGram),
      }));

    return NextResponse.json({
      rate22K,
      rate24K,
      rate18K,
      display22K: rate22K > 0 ? `₹${rate22K.toLocaleString("en-IN")}/g` : "Not set",
      display24K: rate24K > 0 ? `₹${rate24K.toLocaleString("en-IN")}/g` : "Not set",
      changePercent,
      changeDirection,
      ratesByPurityId: latestByPurityId,
      ratesByPurityName,
      history22K,
      updatedAt: rates22K[0]?.effectiveAt ?? recentRates[0]?.effectiveAt ?? null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unable to load gold rates";
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
