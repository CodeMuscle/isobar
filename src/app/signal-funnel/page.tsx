import type { Metadata } from "next";
import { SignalFunnel } from "@/components/pages/insights/signal-funnel";

export const metadata: Metadata = {
  title: "Signal funnel · Isobar",
  description: "What became of every setup the strategy runner found.",
};

export default function SignalFunnelPage() {
  return <SignalFunnel />;
}
