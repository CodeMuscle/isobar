import type { Metadata } from "next";
import { SessionPerformance } from "@/components/pages/session-performance";

export const metadata: Metadata = {
  title: "Session performance · Isobar",
  description: "Paper-account results by trading session and by IST hour.",
};

export default function Page() {
  return <SessionPerformance />;
}
