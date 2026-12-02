import Link from "next/link";

/** What every screen shows to a browser with no app: it never made one, or its app was deleted. */
export function NoApp({ expired = false }: { expired?: boolean }) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 rounded-card border border-border bg-card p-7">
      <h1 className="text-[22px] font-extrabold tracking-[-0.02em]">Create your app first</h1>
      <p className="text-sm text-body">
        {expired && "Your app was deleted: apps are deleted after 24 hours. "}
        Every screen here runs on your own app: its name, its prices, its customers.
      </p>
      <Link href="/create" className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground">
        Create your app
      </Link>
    </div>
  );
}
