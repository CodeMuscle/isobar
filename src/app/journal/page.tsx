import type { Metadata } from "next";
import { Journal } from "@/components/pages/journal";

export const metadata: Metadata = {
  title: "Trade journal · Isobar",
  description: "Closed gold trades from the paper account, manual entries and CSV imports, with notes and CSV export.",
};

export default function Page() {
  return <Journal />;
}
