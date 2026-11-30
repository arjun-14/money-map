function Obj({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[13px] text-accent-text">{children}</span>;
}

export function WhatStripeIsDoing({ items }: { items: { name: string; text: string }[] }) {
  return (
    <section className="rounded-card border border-border bg-card p-[22px] text-sm leading-relaxed text-body">
      <h2 className="mb-2 font-bold text-foreground">What Stripe is doing</h2>
      <div className="flex flex-col gap-2.5">
        {items.map((i) => (
          <p key={i.name}>
            <Obj>{i.name}</Obj> {i.text}
          </p>
        ))}
      </div>
    </section>
  );
}
