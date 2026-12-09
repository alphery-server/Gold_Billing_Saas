"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import Header from "@/components/Header";
import { subscribeRealtimeUpdates } from "@/lib/realtime";

interface DashboardShellProps {
  children: React.ReactNode;
  storeName: string;
  userName: string;
  userRole: string;
  initialGoldRate: string;
  initialChangePercent: string;
  initialChangeDirection: "up" | "down" | "flat";
}

export default function DashboardShell({
  children,
  storeName,
  userName,
  userRole,
  initialGoldRate,
  initialChangePercent,
  initialChangeDirection,
}: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const router = useRouter();
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const scheduleRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        if (document.visibilityState === "visible") {
          router.refresh();
        }
      }, 250);
    };

    const unsubscribe = subscribeRealtimeUpdates(() => {
      scheduleRefresh();
    });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        router.refresh();
      }
    };

    const pollInterval = setInterval(() => {
      if (document.visibilityState === "visible") {
        router.refresh();
      }
    }, 30000);

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      unsubscribe();
      clearInterval(pollInterval);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [router]);

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block">
        <Sidebar storeName={storeName} userName={userName} userRole={userRole} />
      </div>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0"
            style={{ background: "rgba(0,0,0,0.6)" }}
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 z-50">
            <Sidebar storeName={storeName} userName={userName} userRole={userRole} />
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Header
          onMenuToggle={() => setMobileMenuOpen(!mobileMenuOpen)}
          mobileMenuOpen={mobileMenuOpen}
          initialGoldRate={initialGoldRate}
          initialChangePercent={initialChangePercent}
          initialChangeDirection={initialChangeDirection}
        />
        <main
          className="flex-1 overflow-y-auto p-6"
          style={{ background: "var(--bg-base)" }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
