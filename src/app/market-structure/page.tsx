import type { Metadata } from "next";
import { MarketStructure } from "@/components/pages/market-structure";

export const metadata: Metadata = {
  title: "Market structure · Isobar",
  description: "Structure breaks, sweeps, liquidity pools, fair value gaps and order blocks for gold.",
};

export default function Page() {
  return <MarketStructure />;
}
