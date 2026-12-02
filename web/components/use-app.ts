"use client";

import { createContext, useContext } from "react";

export type AppState = {
  /** `expired`: the visitor had an app, Money Map deleted it after 24 hours, and the stale cookie was cleared. */
  status: "loading" | "visitor" | "expired";
  /** What sentences call the app: the visitor's own name for it. */
  brand: string;
  original: { month: number; year: number | null };
  /** False until the API has answered: `brand` may come from the cookie and `original` is only a placeholder. */
  ready: boolean;
  /** Whether the app sells a yearly plan. Assumed true until the API answers. */
  hasYearly: boolean;
};

export const UNKNOWN_APP: AppState = {
  status: "loading",
  brand: "your app",
  original: { month: 900, year: 9000 },
  ready: false,
  hasYearly: true,
};

export const AppContext = createContext<AppState>(UNKNOWN_APP);

/** Whose app this browser is looking at. One answer per screen, loaded by `AppProvider`. */
export const useApp = () => useContext(AppContext);
