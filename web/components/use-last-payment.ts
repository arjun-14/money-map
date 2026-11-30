"use client";

import { useMemo, useSyncExternalStore } from "react";

import {
  getLastPaymentRaw,
  getServerLastPaymentRaw,
  parseLastPayment,
  subscribeLastPayment,
} from "@/lib/last-payment";

export function useLastPayment() {
  const raw = useSyncExternalStore(subscribeLastPayment, getLastPaymentRaw, getServerLastPaymentRaw);
  return useMemo(() => parseLastPayment(raw), [raw]);
}
