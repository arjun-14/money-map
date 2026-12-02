"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { shortDateUtc } from "@/lib/payment";
import { MAX_CUSTOMERS, MONTHS, addRefusal, suggestName, type Draft, type Interval, type LaneSpec } from "@/lib/scenario";

type Props = {
  draft: Draft;
  firstName: string;
  periods: number[];
  intervals: Interval[]; // the plans the app sells
  priceOf: (interval: Interval) => string; // "Monthly $12"
  onAdd: (customer: LaneSpec) => void;
};

const field = "rounded-[10px] border border-border bg-card px-[11px] py-[9px] text-sm text-foreground";
const label = "text-xs font-bold text-body";

export function AddCustomerForm({ draft, firstName, periods, intervals, priceOf, onAdd }: Props) {
  const taken = [firstName, ...draft.added.map((c) => c.name)];
  const [name, setName] = useState(() => suggestName(taken));
  const [interval, setPlan] = useState<Interval>("month");
  const [join, setJoin] = useState(1);
  const refusal = addRefusal(draft, firstName, name);
  const full = draft.added.length + 1 >= MAX_CUSTOMERS;

  return (
    <form
      aria-label="Add a customer"
      className="mt-2 flex flex-wrap items-end gap-3 rounded-2xl border border-dashed border-cell-covered bg-subtle px-4 py-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (refusal) return;
        onAdd({ name, interval, join_period: join });
        setName(suggestName([...taken, name]));
      }}
    >
      <label className="flex flex-col gap-[5px]">
        <span className={label}>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} className={`w-[130px] ${field}`} />
      </label>
      <div className="flex flex-col gap-[5px]">
        <span className={label}>Plan</span>
        <div role="group" aria-label="Plan" className="inline-flex rounded-[10px] bg-timeline p-[3px]">
          {intervals.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={interval === option}
              onClick={() => setPlan(option)}
              className={`cursor-pointer rounded-lg px-2.5 py-[7px] text-xs font-bold ${
                interval === option ? "bg-card text-accent-text shadow-sm" : "text-body"
              }`}
            >
              {priceOf(option)}
            </button>
          ))}
        </div>
      </div>
      <label className="flex flex-col gap-[5px]">
        <span className={label}>Joins on</span>
        <select value={join} onChange={(e) => setJoin(Number(e.target.value))} className={field}>
          {periods.slice(1, MONTHS).map((start, i) => (
            <option key={start} value={i + 1}>
              {shortDateUtc(start)}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" disabled={refusal !== null} className="h-auto rounded-[10px] px-4 py-[11px] text-sm font-bold">
        + Add customer
      </Button>
      <span className="pb-2.5 text-xs text-muted-foreground" data-testid="add-hint">
        {full || (refusal && name) ? refusal : "Each customer gets their own test clock."}
      </span>
    </form>
  );
}
