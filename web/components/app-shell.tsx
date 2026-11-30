import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV = [
  { label: "Your first dollar", href: "/pricing", active: true },
  { label: "Time machine" },
  { label: "Upgrades" },
  { label: "Where money goes" },
  { label: "Founder metrics" },
  { label: "Pricing playground" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-wrap">
      <aside className="flex min-w-[200px] max-w-[240px] flex-[1_1_220px] flex-col gap-7 border-r border-border bg-card px-5 py-7">
        <Logo size={30} wordmark />
        <nav aria-label="Main" className="flex flex-col gap-1 text-sm font-medium">
          {NAV.map((item) =>
            item.active ? (
              <a
                key={item.label}
                href={item.href}
                aria-current="page"
                className="rounded-[10px] bg-accent-tint px-3 py-2.5 text-accent-tint-text"
              >
                {item.label}
              </a>
            ) : (
              <span
                key={item.label}
                aria-disabled="true"
                title="Coming in a later slice"
                className="rounded-[10px] px-3 py-2.5 text-muted-foreground"
              >
                {item.label}
              </span>
            ),
          )}
        </nav>
        <p className="mt-auto rounded-xl border border-border bg-subtle p-3 text-xs leading-normal text-muted-foreground">
          Running on a Stripe sandbox. No real money moves.
        </p>
      </aside>
      <main className="min-w-0 flex-[999_1_560px] px-11 pb-12 pt-9">
        <div className="mx-auto flex max-w-[960px] flex-col gap-6">
          <div className="flex justify-end">
            <ThemeToggle />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
