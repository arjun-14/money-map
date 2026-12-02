import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";

import { AppProvider, UnlessExpired } from "@/components/app-provider";
import { AppSwitcher } from "@/components/app-switcher";
import { Logo } from "@/components/logo";
import { NoApp } from "@/components/no-app";
import { ThemeToggle } from "@/components/theme-toggle";
import { BRAND_COOKIE, sessionFromCookie } from "@/lib/create-app";

const NAV = [
  { id: "first-dollar", label: "Your first dollar", href: "/pricing" },
  { id: "time-machine", label: "Time machine", href: "/time-machine" },
  { id: "upgrades", label: "Upgrades", href: "/upgrades" },
  { id: "money-flow", label: "Where money goes", href: "/where-money-goes" },
  { id: "metrics", label: "Founder metrics", href: "/metrics" },
  { id: "playground", label: "Pricing playground", href: "/playground" },
];

/** Without an app there is nothing to show. Decided on the server, so the screen never mounts or asks for data. */
async function NeedsApp({ children }: { children: React.ReactNode }) {
  if (!sessionFromCookie((await cookies()).toString())) return <NoApp />;
  return <UnlessExpired>{children}</UnlessExpired>;
}

/** The server knows from the cookies whose app this is, so every screen has the right name on the first paint. */
async function AppSession({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const brand = sessionFromCookie(jar.toString())
    ? (jar.get(BRAND_COOKIE)?.value ?? null)
    : null;
  return (
    <AppProvider initialBrand={brand ? decodeURIComponent(brand) : null}>
      {children}
    </AppProvider>
  );
}

export function AppShell({
  children,
  active = "first-dollar",
}: {
  children: React.ReactNode;
  active?: string;
}) {
  return (
    <Suspense fallback={null}>
      <AppSession>
        <div className="flex min-h-screen flex-wrap">
          <aside className="flex min-w-[200px] max-w-[240px] flex-[1_1_220px] flex-col gap-7 border-r border-border bg-card px-5 py-7">
            <Link href="/" aria-label="Money Map home" className="self-start">
              <Logo size={30} wordmark />
            </Link>
            <AppSwitcher />
            <nav
              aria-label="Main"
              className="flex flex-col gap-1 text-sm font-medium"
            >
              {NAV.map((item) =>
                item.href ? (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={item.id === active ? "page" : undefined}
                    className={
                      item.id === active
                        ? "rounded-[10px] bg-accent-tint px-3 py-2.5 text-accent-tint-text"
                        : "rounded-[10px] px-3 py-2.5 hover:bg-subtle hover:text-foreground"
                    }
                  >
                    {item.label}
                  </a>
                ) : (
                  <span
                    key={item.id}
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
              <NeedsApp>{children}</NeedsApp>
            </div>
          </main>
        </div>
      </AppSession>
    </Suspense>
  );
}
