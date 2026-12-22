import type { Metadata } from "next";
import { StrategyEdge } from "@/components/pages/insights/strategy-edge";

export const metadata: Metadata = {
  title: "Strategy edge · Isobar",
  description: "Which strategies really earn, and which ride on luck.",
};

export default function StrategyEdgePage() {
  return <StrategyEdge />;
}
