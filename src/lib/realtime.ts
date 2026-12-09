export const REALTIME_CHANNEL = "jewelbill-realtime";

export type RealtimeTopic =
  | "data"
  | "gold-rate"
  | "sale"
  | "inventory"
  | "product"
  | "customer"
  | "estimate"
  | "order"
  | "purchase"
  | "supplier"
  | "return"
  | "old-gold"
  | "expense"
  | "settings"
  | "report";

/**
 * Broadcast a data mutation across the current tab and any open tabs/counters.
 */
export function notifyRealtimeUpdate(topic: RealtimeTopic = "data"): void {
  if (typeof window === "undefined") return;

  window.dispatchEvent(new CustomEvent("jewelbill-realtime", { detail: { topic } }));
  if (topic === "gold-rate") {
    window.dispatchEvent(new Event("gold-rate-updated"));
  }

  try {
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel(REALTIME_CHANNEL);
      channel.postMessage({ topic, ts: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

/**
 * Subscribe to real-time data change notifications from current or sibling tabs.
 */
export function subscribeRealtimeUpdates(
  onUpdate: (topic: RealtimeTopic) => void
): () => void {
  if (typeof window === "undefined") return () => {};

  const handleWindowEvent = (event: Event) => {
    const custom = event as CustomEvent<{ topic?: RealtimeTopic }>;
    onUpdate(custom.detail?.topic ?? "data");
  };

  window.addEventListener("jewelbill-realtime", handleWindowEvent);

  let channel: BroadcastChannel | null = null;
  try {
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel(REALTIME_CHANNEL);
      channel.onmessage = (msg) => {
        const topic = (msg.data?.topic as RealtimeTopic | undefined) ?? "data";
        if (topic === "gold-rate") {
          window.dispatchEvent(new Event("gold-rate-updated"));
        }
        onUpdate(topic);
      };
    }
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener("jewelbill-realtime", handleWindowEvent);
    channel?.close();
  };
}
