import type { Metadata } from "next";
import { Execution } from "@/components/pages/execution";

export const metadata: Metadata = {
  title: "Execution monitor · Isobar",
  description: "Paper fills, slippage, spread at execution, rejections and stop and target changes.",
};

export default function Page() {
  return <Execution />;
}
