import type { Interval } from "@/lib/plans";

/** The browser's memory of the last payment. There is no login, so this is how "you already subscribed" works. */
export type LastPayment = {
  sessionId: string;
  interval: Interval;
  gross: number; // minor units
  currency: string;
  /** Which app it was for: the visitor session cookie, or "" for the SafePlate demo. */
  app?: string;
};

export const LAST_PAYMENT_KEY = "moneymap:last-payment";
const CHANGED = "moneymap:last-payment-changed";

/** Returns the saved payment, or null if nothing is saved or the data is not the right shape. */
export function parseLastPayment(raw: string | null): LastPayment | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (
      typeof v?.sessionId === "string" &&
      v.sessionId &&
      (v.interval === "month" || v.interval === "year") &&
      Number.isInteger(v.gross) &&
      typeof v.currency === "string" &&
      v.currency
    ) {
      return {
        sessionId: v.sessionId,
        interval: v.interval,
        gross: v.gross,
        currency: v.currency,
        app: typeof v.app === "string" ? v.app : "",
      };
    }
  } catch {
    // fall through
  }
  return null;
}

export function saveLastPayment(p: LastPayment) {
  localStorage.setItem(LAST_PAYMENT_KEY, JSON.stringify(p));
  window.dispatchEvent(new Event(CHANGED));
}

export function forgetLastPayment() {
  localStorage.removeItem(LAST_PAYMENT_KEY);
  window.dispatchEvent(new Event(CHANGED));
}

// useSyncExternalStore wiring: snapshot is the raw string so it stays referentially stable.
export function subscribeLastPayment(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}
export const getLastPaymentRaw = () => localStorage.getItem(LAST_PAYMENT_KEY);
export const getServerLastPaymentRaw = () => null;
