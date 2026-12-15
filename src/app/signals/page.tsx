import type { Metadata } from "next";
import { Signals } from "@/components/pages/signals";

export const metadata: Metadata = {
  title: "Signals · Isobar",
  description: "Live trade setups for gold with confirmations, expiry, and accept or reject.",
};

export default function Page() {
  return <Signals />;
}
