"use client";

import { useMemo, useSyncExternalStore } from "react";

import { sessionFromCookie } from "@/lib/create-app";
import {
  getLastPaymentRaw,
  getServerLastPaymentRaw,
  parseLastPayment,
  subscribeLastPayment,
} from "@/lib/last-payment";

export function useLastPayment() {
  const raw = useSyncExternalStore(subscribeLastPayment, getLastPaymentRaw, getServerLastPaymentRaw);
  return useMemo(() => {
    const last = parseLastPayment(raw);
    // A payment belongs to the app it was made in; never show it on another one.
    if (!last || typeof document === "undefined") return last;
    return last.app === (sessionFromCookie(document.cookie) ?? "") ? last : null;
  }, [raw]);
}
