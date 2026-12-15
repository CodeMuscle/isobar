import type { Metadata } from "next";
import { Settings } from "@/components/pages/settings";

export const metadata: Metadata = {
  title: "Sync & connections · Isobar",
  description: "Owner passphrase, sync between devices, the read-only MT5 bridge, gold price history and the AI brief.",
};

export default function Page() {
  return <Settings />;
}
