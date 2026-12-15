import type { Metadata } from "next";
import { Rulebook } from "@/components/pages/rulebook";

export const metadata: Metadata = {
  title: "Strategy rulebook · Isobar",
  description: "Versioned strategy rules saved on this device, used by backtest and replay.",
};

export default function Page() {
  return <Rulebook />;
}
