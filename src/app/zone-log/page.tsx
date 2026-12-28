import type { Metadata } from "next";
import { ZoneLog } from "@/components/pages/zone-log";

export const metadata: Metadata = {
  title: "Zone log · Isobar",
  description: "Zones you mark by hand, and how often and how fast gold came back to them.",
};

export default function Page() {
  return <ZoneLog />;
}
