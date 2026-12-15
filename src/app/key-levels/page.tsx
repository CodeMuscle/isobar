import type { Metadata } from "next";
import { KeyLevels } from "@/components/pages/key-levels";

export const metadata: Metadata = {
  title: "Key levels · Isobar",
  description: "Daily, weekly, pivot, session and swing levels for gold, with distance in daily ATR.",
};

export default function Page() {
  return <KeyLevels />;
}
