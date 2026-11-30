"use client";

import Link from "next/link";

import { useLastPayment } from "@/components/use-last-payment";
import { forgetLastPayment } from "@/lib/last-payment";
import { formatMoney } from "@/lib/money";

export function LastPaymentBanner() {
  const last = useLastPayment();
  if (!last) return null;
  const plan = last.interval === "year" ? "yearly" : "monthly";
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-success-bg px-6 py-4 text-sm text-success"
    >
      <span className="font-semibold">
        You subscribed to Pro {plan}, <span className="font-mono">{formatMoney(last.gross, last.currency)}</span>.
      </span>
      <span className="flex items-center gap-4">
        <Link
          href={`/success?session_id=${encodeURIComponent(last.sessionId)}`}
          className="font-bold underline underline-offset-4"
        >
          View your payment →
        </Link>
        <button type="button" onClick={forgetLastPayment} className="underline underline-offset-4">
          Forget this
        </button>
      </span>
    </div>
  );
}
