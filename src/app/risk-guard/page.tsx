import type { Metadata } from "next";
import { RiskGuard } from "@/components/pages/risk-guard";

export const metadata: Metadata = {
  title: "Risk guard · Isobar",
  description: "Loss, drawdown, exposure, spread, news and session limits with a kill switch for the paper account.",
};

export default function Page() {
  return <RiskGuard />;
}
