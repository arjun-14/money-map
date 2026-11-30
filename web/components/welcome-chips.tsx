import { getPlans } from "@/lib/api";
import { formatMoney } from "@/lib/money";

const chipClass =
  "rounded-lg border border-border bg-subtle px-2 py-[5px] font-mono text-xs text-body";

/** Only facts we can prove: the live prices. If Stripe is unreachable, show no chips at all. */
export async function WelcomeChips() {
  let chips: string[] = [];
  try {
    const { plans } = await getPlans();
    chips = plans.map((p) => `${formatMoney(p.amount, p.currency).replace(".00", "")} / ${p.interval}`);
  } catch {
    // no chips
  }
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((c) => (
        <span key={c} className={chipClass}>
          {c}
        </span>
      ))}
    </div>
  );
}
