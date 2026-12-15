import type { Metadata, Viewport } from "next";
import { DM_Mono, Mona_Sans } from "next/font/google";
import { AppShell } from "@/components/shell/app-shell";
import { THEME_COLOR, THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Mona Sans for reading and headings, DM Mono for prices and figures.
const mona = Mona_Sans({ subsets: ["latin"], variable: "--font-mona" });
const dmMono = DM_Mono({ subsets: ["latin"], variable: "--font-dm-mono", weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Isobar",
  description:
    "Live gold, bitcoin, WTI crude and Nasdaq 100 prices, a countdown to the next high-impact release, candles, a paper desk and an IST economic calendar.",
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR.dark,
  colorScheme: "dark light",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The pre-paint script swaps the theme class before React hydrates, so <html> differs on purpose.
    <html lang="en" className={`dark ${mona.variable} ${dmMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
