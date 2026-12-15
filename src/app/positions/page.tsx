import type { Metadata } from "next";
import { Positions } from "@/components/pages/positions";

export const metadata: Metadata = {
  title: "Open positions · Isobar",
  description: "Open paper positions across symbols with live P/L, risk, stop and target management.",
};

export default function Page() {
  return <Positions />;
}
