import type { Metadata } from "next";
import { AlgoBot } from "@/components/pages/algo-bot";

export const metadata: Metadata = {
  title: "Algo bot monitor · Isobar",
  description: "Start, pause and tune the paper-trading bot, with its decisions and log.",
};

export default function Page() {
  return <AlgoBot />;
}
