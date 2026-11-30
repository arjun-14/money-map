"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

export function SubscribeButton() {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");

  async function subscribe() {
    setState("loading");
    try {
      const res = await fetch("/api/checkout", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail ?? "Could not start checkout");
      window.location.assign(body.url);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not start checkout");
      setState("error");
    }
  }

  return (
    <div className="mt-6">
      <Button
        onClick={subscribe}
        disabled={state === "loading"}
        className="h-auto rounded-xl px-[18px] py-3 text-sm font-semibold"
      >
        {state === "loading" ? "Opening Checkout…" : "Subscribe to SafePlate"}
      </Button>
      {state === "error" && (
        <p role="alert" className="mt-3 inline-block rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {message}
        </p>
      )}
    </div>
  );
}
