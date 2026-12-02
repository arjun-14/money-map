import { CELL_LABEL, CELL_STYLE, EVENTS, EventIcon } from "@/components/time-machine/events";
import { shortDateUtc } from "@/lib/payment";
import { blockedReason, cellsFor, type EventType, type LaneSpec, type PlacedEvent, type RunMonth } from "@/lib/scenario";

type Props = {
  lane: number; // 0 is the first customer, who paid at checkout
  customer: LaneSpec;
  months: RunMonth[]; // what is on screen for them
  events: PlacedEvent[];
  periods: number[];
  price: string | null; // "Monthly $12"
  summary: string;
  selected: EventType | null;
  locked: boolean; // a year exists: nothing about it can change
  replay: number | null;
  onCell: (month: number, blocked: string | null) => void;
  onRemove: () => void;
};

const LOCK = "M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3";

/** One customer's name and twelve billing days. */
export function LaneRow({ lane, customer, months, events, periods, price, summary, selected, locked, replay, onCell, onRemove }: Props) {
  const { name, join_period: join } = customer;
  const first = lane === 0;
  const cells = cellsFor(months, join);

  return (
    <div data-testid="lane-row" className="flex flex-col gap-2 border-t border-timeline py-2.5 sm:flex-row sm:items-center sm:gap-1">
      <div className="flex shrink-0 flex-col items-start gap-1 sm:w-[162px]">
        <div className="max-w-full truncate text-[15px] font-extrabold">{name}</div>
        {first && <span className="rounded-full bg-success-bg px-[7px] py-[3px] text-[10px] font-extrabold text-success">FIRST PAYMENT</span>}
        <div className="text-xs text-muted-foreground">
          {price} · {first ? "paid at checkout" : `joins ${shortDateUtc(periods[join])}`}
        </div>
        <div className="text-xs text-muted-foreground" data-testid="lane-summary">{summary}</div>
      </div>
      <div role="group" aria-label={`${name}, 12 billing periods`} className="flex flex-1 gap-1">
        {cells.map((cell, month) => {
          const placed = events.find((e) => e.lane === lane && e.month === month);
          const def = EVENTS.find((e) => e.type === placed?.type);
          const open = !locked && month > join;
          const blocked = open && !placed ? blockedReason(events, lane, month, selected, customer) : null;
          const label = cell === "upcoming" && def ? def.label : CELL_LABEL[cell] + (def ? ` (${def.label})` : "");
          const title = `${name}, ${shortDateUtc(periods[month])}`;
          return (
            <div key={month} className="group relative flex min-w-0 flex-1">
              <button
                type="button"
                aria-label={`${title}: ${label}${blocked ? `. ${blocked}` : ""}`}
                title={blocked ? undefined : `${title}: ${label}`}
                disabled={!open}
                aria-disabled={blocked ? true : undefined}
                onClick={() => onCell(month, blocked)}
                className={`flex h-11 w-full min-w-0 items-center justify-center rounded-[10px] text-[13px] font-extrabold outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text ${CELL_STYLE[cell]} ${
                  def ? `border-2 ${def.style}` : ""
                } ${replay === month + 1 ? "ring-[3px] ring-cell-ring" : ""} ${
                  blocked ? "cursor-not-allowed opacity-50" : open ? "cursor-pointer hover:brightness-95" : "cursor-default"
                }`}
              >
                {def ? <EventIcon path={def.icon} /> : cell === "checkout" ? <span aria-hidden="true">✓</span> : null}
              </button>
              {blocked && (
                <span
                  aria-hidden="true"
                  data-testid={`tip-${month}`}
                  className={`pointer-events-none absolute bottom-full z-10 mb-1.5 w-max max-w-[240px] rounded-md bg-foreground px-2 py-1 text-center text-xs font-semibold text-background opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 ${
                    month >= 8 ? "right-0" : month <= 3 ? "left-0" : "left-1/2 -translate-x-1/2"
                  }`}
                >
                  {blocked}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex shrink-0 justify-end sm:w-8">
        {first ? (
          <span title="Paid on Your first dollar, so they stay" className="hidden size-8 items-center justify-center text-muted-foreground sm:flex">
            <EventIcon path={LOCK} />
            <span className="sr-only">Paid on Your first dollar, so they stay</span>
          </span>
        ) : (
          !locked && (
            <button
              type="button"
              aria-label={`Remove ${name}`}
              title={`Remove ${name}`}
              onClick={onRemove}
              className="flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-border bg-card text-muted-foreground hover:text-failure"
            >
              <EventIcon path="M6 6l12 12M18 6L6 18" />
            </button>
          )
        )}
      </div>
    </div>
  );
}
