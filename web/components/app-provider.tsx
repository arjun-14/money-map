"use client";

import { createContext, useContext } from "react";

/** The visitor's app name as the server read it from the cookies, so screens say the right name from the first paint. */
const InitialBrand = createContext<string | null>(null);

export function AppProvider({ initialBrand, children }: { initialBrand: string | null; children: React.ReactNode }) {
  return <InitialBrand.Provider value={initialBrand}>{children}</InitialBrand.Provider>;
}

export const useInitialBrand = () => useContext(InitialBrand);
