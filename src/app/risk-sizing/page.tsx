import type { Metadata } from "next";
import { RiskSizing } from "@/components/pages/risk-sizing";

export const metadata: Metadata = {
  title: "Risk & sizing · Isobar",
  description: "Lot size calculator with validation, and the paper account's risk settings.",
};

export default function Page() {
  return <RiskSizing />;
}
