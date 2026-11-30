"use client";

import { useSearchParams } from "next/navigation";

import { PaymentView } from "@/components/payment-view";

export function SuccessContent() {
  return <PaymentView sessionId={useSearchParams().get("session_id")} />;
}
