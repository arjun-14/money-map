"use client";

import { useState } from "react";

import { useLastPayment } from "@/components/use-last-payment";
import { Button } from "@/components/ui/button";

export function SubscribeButton({
  priceId,
  label,
  highlighted = false,
}: {
  priceId: string;
  label: string;
  highlighted?: boolean;
}) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const paidBefore = useLastPayment() !== null;

  async function subscribe() {
    setState("loading");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ price_id: priceId }),
      });
      const body = await res.json();
      if (res.status === 400) {
        // The page is out of date (a new app or new prices were made since it loaded): show the current ones.
        setMessage("The prices changed. Refreshing the page…");
        setState("error");
        setTimeout(() => window.location.reload(), 1200);
        return;
      }
      if (!res.ok) throw new Error(body.detail ?? "Could not start checkout");
      window.location.assign(body.url);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not start checkout");
      setState("error");
    }
  }

  return (
    <div>
      <Button
        onClick={subscribe}
        disabled={state === "loading"}
        variant={highlighted ? "default" : "outline"}
        className="h-auto w-full rounded-xl px-[18px] py-3 text-sm font-semibold active:translate-none! after:absolute after:inset-0 after:rounded-card after:content-['']"
      >
        {state === "loading" ? "Opening Checkout…" : paidBefore ? "Pay again (new test customer)" : label}
      </Button>
      {state === "error" && (
        <p role="alert" className="mt-3 rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {message}
        </p>
      )}
    </div>
  );
}
