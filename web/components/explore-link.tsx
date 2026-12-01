"use client";

import Link from "next/link";

import { clearedSessionCookie } from "@/lib/create-app";

/** Opens the SafePlate demo. A visitor who made their own app still has its cookie, so it is dropped first. */
export function ExploreLink({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <Link
      href="/pricing"
      className={className}
      onClick={() => {
        document.cookie = clearedSessionCookie();
      }}
    >
      {children}
    </Link>
  );
}
