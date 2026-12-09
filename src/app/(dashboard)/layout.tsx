import DashboardShell from "@/components/DashboardShell";
import { getActiveTenantContext } from "@/lib/auth";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  SHOP_OWNER: "Shop Owner",
  MANAGER: "Manager",
  CASHIER: "Cashier",
  ACCOUNTANT: "Accountant",
  STAFF: "Staff",
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { session, tenantId } = await getActiveTenantContext();

  const [tenant, recent22KRates] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    }),
    prisma.goldRate.findMany({
      where: {
        tenantId,
        purity: { name: { contains: "22" } },
      },
      orderBy: { effectiveAt: "desc" },
      take: 2,
    }),
  ]);

  const latest22K = recent22KRates[0] ? Number(recent22KRates[0].ratePerGram) : 0;
  const prev22K = recent22KRates[1] ? Number(recent22KRates[1].ratePerGram) : null;
  let pct = 0;
  if (prev22K && prev22K > 0 && latest22K > 0) {
    pct = Math.round(((latest22K - prev22K) / prev22K) * 10000) / 100;
  }

  const initialGoldRate =
    latest22K > 0 ? `₹${latest22K.toLocaleString("en-IN")}/g` : "Not set";
  const initialChangePercent = `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
  const initialChangeDirection = pct > 0 ? "up" : pct < 0 ? "down" : "flat";

  return (
    <DashboardShell
      storeName={tenant?.name || "Showroom"}
      userName={session.name || "Staff"}
      userRole={ROLE_LABELS[session.role] || session.role}
      initialGoldRate={initialGoldRate}
      initialChangePercent={initialChangePercent}
      initialChangeDirection={initialChangeDirection}
    >
      {children}
    </DashboardShell>
  );
}
