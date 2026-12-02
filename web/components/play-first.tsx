import Link from "next/link";

/** What the money screens show until the latest year has been played to the end. */
export function PlayFirst({ testId, then, already }: { testId: string; then: string; already: string }) {
  return (
    <section className="rounded-card border border-border bg-card px-7 py-6" data-testid={testId}>
      <h2 className="text-lg font-extrabold">Play the time machine first</h2>
      <p className="mt-1 text-[15px] text-body">
        Play a year in the{" "}
        <Link href="/time-machine" className="font-semibold text-accent-text hover:underline">
          time machine
        </Link>{" "}
        {then} Already played it? {already}
      </p>
    </section>
  );
}
