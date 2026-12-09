"use client";

import { Bell, Search, Menu, X, Zap, AlertTriangle, Package, Receipt } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { subscribeRealtimeUpdates } from "@/lib/realtime";

interface HeaderProps {
  onMenuToggle?: () => void;
  mobileMenuOpen?: boolean;
  initialGoldRate: string;
  initialChangePercent: string;
  initialChangeDirection: "up" | "down" | "flat";
}

interface SearchHit {
  id: string;
  type: "PRODUCT" | "CUSTOMER" | "INVOICE" | "ORDER";
  title: string;
  subtitle: string;
  href: string;
}

interface NotificationItem {
  id: string;
  kind: "LOW_STOCK" | "ORDER_READY" | "PAYMENT_DUE";
  title: string;
  detail: string;
  href: string;
}

export default function Header({
  onMenuToggle,
  mobileMenuOpen,
  initialGoldRate,
  initialChangePercent,
  initialChangeDirection,
}: HeaderProps) {
  const router = useRouter();
  const rateSig = `${initialGoldRate}|${initialChangePercent}|${initialChangeDirection}`;
  const [prevRateSig, setPrevRateSig] = useState(rateSig);
  const [goldRate, setGoldRate] = useState(initialGoldRate);
  const [changePercent, setChangePercent] = useState(initialChangePercent);
  const [changeDirection, setChangeDirection] = useState<"up" | "down" | "flat">(initialChangeDirection);
  if (prevRateSig !== rateSig) {
    setPrevRateSig(rateSig);
    setGoldRate(initialGoldRate);
    setChangePercent(initialChangePercent);
    setChangeDirection(initialChangeDirection);
  }

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const notifBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;

    const loadRate = async () => {
      try {
        const res = await fetch("/api/gold-rate", { cache: "no-store" });
        if (res.ok && active) {
          const data = await res.json();
          if (data.display22K) setGoldRate(data.display22K);
          if (data.changePercent) setChangePercent(data.changePercent);
          if (data.changeDirection) setChangeDirection(data.changeDirection);
        }
      } catch (e) {
        console.error("Failed to fetch live rate:", e);
      }
    };

    const loadNotifications = async () => {
      try {
        const res = await fetch("/api/notifications", { cache: "no-store" });
        if (res.ok && active) {
          const data = await res.json();
          if (Array.isArray(data.items)) {
            setNotifications(data.items);
          }
        }
      } catch (e) {
        console.error("Failed to fetch notifications:", e);
      }
    };

    void loadRate();
    void loadNotifications();

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadRate();
        void loadNotifications();
      }
    }, 15000);

    const onRateUpdated = () => {
      void loadRate();
    };

    const unsubscribe = subscribeRealtimeUpdates((topic) => {
      if (topic === "gold-rate") {
        void loadRate();
      }
      void loadNotifications();
    });

    window.addEventListener("gold-rate-updated", onRateUpdated);
    return () => {
      active = false;
      clearInterval(interval);
      unsubscribe();
      window.removeEventListener("gold-rate-updated", onRateUpdated);
    };
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setSearchResults(Array.isArray(data.results) ? data.results : []);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setNotifOpen(false);
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (notifBoxRef.current && !notifBoxRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const badgeStyle =
    changeDirection === "down"
      ? { background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca" }
      : changeDirection === "flat"
        ? { background: "#f8fafc", color: "#475569", border: "1px solid #e2e8f0" }
        : { background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0" };

  const arrowSymbol = changeDirection === "down" ? "↓" : changeDirection === "flat" ? "•" : "↑";

  return (
    <header
      className="flex items-center gap-4 px-6 py-3.5 border-b sticky top-0 z-30 shadow-xs"
      style={{
        background: "rgba(255, 255, 255, 0.9)",
        borderColor: "var(--border)",
        backdropFilter: "blur(16px)",
      }}
    >
      {/* Mobile menu button */}
      <button
        onClick={onMenuToggle}
        className="lg:hidden btn-ghost p-2"
        id="mobile-menu-toggle"
        aria-label="Toggle menu"
      >
        {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
      </button>

      {/* Live Global Search */}
      <div ref={searchBoxRef} className="search-wrapper max-w-md hidden sm:flex relative flex-1">
        <Search size={16} className="search-icon-left" />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onFocus={() => setSearchOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            setSearchQuery(val);
            setSearchOpen(true);
            if (val.trim().length < 2) {
              setSearchResults([]);
              setSearching(false);
            } else {
              setSearching(true);
            }
          }}
          placeholder="Search products, invoices, customers…"
          className="input search-input pr-16 py-2 text-sm bg-slate-50/70 border-slate-200 focus:bg-white transition-all shadow-xs"
          id="global-search"
          aria-label="Search products, invoices, customers"
        />
        <kbd className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-semibold tracking-wider text-slate-400 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 pointer-events-none select-none">
          Ctrl K
        </kbd>

        {searchOpen && searchQuery.trim().length >= 2 && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-white rounded-xl border border-slate-200 shadow-xl z-50 overflow-hidden">
            {searching ? (
              <p className="p-3 text-xs text-slate-400">Searching live database…</p>
            ) : searchResults.length === 0 ? (
              <p className="p-3 text-xs text-slate-400">No matching products, customers, invoices, or orders.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {searchResults.map((hit) => (
                  <button
                    key={`${hit.type}-${hit.id}`}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      setSearchQuery("");
                      setSearchResults([]);
                      setSearching(false);
                      router.push(hit.href);
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-amber-50/60 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">{hit.title}</p>
                      <p className="text-[11px] text-slate-500 truncate">{hit.subtitle}</p>
                    </div>
                    <span className="badge badge-gold text-[10px] shrink-0">{hit.type}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ml-auto flex items-center gap-3">
        {/* Live Gold Rate Badge */}
        <Link
          href="/gold-rates"
          className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl border hover:opacity-90 transition-opacity"
          style={{
            background: "#fffbeb",
            borderColor: "#fde68a",
          }}
        >
          <Zap size={14} style={{ color: "var(--gold-600)" }} />
          <span className="text-xs font-semibold" style={{ color: "var(--gold-800)" }}>
            22K Gold:
          </span>
          <span className="text-sm font-bold text-gold">{goldRate}</span>
          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md" style={badgeStyle}>
            {arrowSymbol} {changePercent.replace(/^[+-]/, "")}
          </span>
        </Link>

        {/* Live Notifications */}
        <div ref={notifBoxRef} className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen((prev) => !prev)}
            className="relative btn-ghost p-2.5 rounded-xl hover:bg-slate-100"
            id="notifications-btn"
            aria-label="Notifications"
          >
            <Bell size={18} />
            {notifications.length > 0 && (
              <span
                className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center"
                style={{ background: "var(--gold-500)" }}
              >
                {notifications.length}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-1.5 w-80 bg-white rounded-xl border border-slate-200 shadow-xl z-50 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Live Store Alerts</span>
                <span className="text-[11px] font-semibold text-slate-400">
                  {notifications.length} active
                </span>
              </div>
              {notifications.length === 0 ? (
                <p className="p-4 text-xs text-slate-400 text-center">
                  All stock, orders, and receivables are clear.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        router.push(n.href);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors flex items-start gap-2.5"
                    >
                      <span className="mt-0.5 text-amber-600 shrink-0">
                        {n.kind === "LOW_STOCK" ? (
                          <AlertTriangle size={14} className="text-red-500" />
                        ) : n.kind === "ORDER_READY" ? (
                          <Package size={14} className="text-amber-600" />
                        ) : (
                          <Receipt size={14} className="text-indigo-600" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 leading-snug">{n.title}</p>
                        <p className="text-[11px] text-slate-500 truncate">{n.detail}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quick Action — New Bill */}
        <Link href="/billing" className="btn-gold hidden sm:inline-flex shadow-sm" id="header-new-bill-btn">
          <Zap size={15} />
          New Bill
        </Link>
      </div>
    </header>
  );
}
