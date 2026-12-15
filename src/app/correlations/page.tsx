import type { Metadata } from "next";
import { Correlations } from "@/components/pages/correlations";

export const metadata: Metadata = {
  title: "Correlations · Isobar",
  description: "Gold's 20, 50 and 100-day correlation with the dollar, yields, silver and the S&P 500.",
};

export default function Page() {
  return <Correlations />;
}
