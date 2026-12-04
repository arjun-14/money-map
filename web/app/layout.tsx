import type { Metadata } from "next";
import { DM_Mono, Manrope } from "next/font/google";

import { VisitCounter } from "@/components/visit-counter";
import "./globals.css";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const dmMono = DM_Mono({
  variable: "--font-dm-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Money Map",
  description: "Follow every dollar from customer to balance, on a Stripe sandbox.",
};

// Runs before first paint: light unless the visitor saved dark.
const themeScript = `(function(){try{var s=localStorage.getItem("theme");var d=s==="dark";document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${manrope.variable} ${dmMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen antialiased">
        {children}
        <VisitCounter />
      </body>
    </html>
  );
}
