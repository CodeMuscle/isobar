import type { Metadata } from "next";
import { PnlDashboard } from "@/components/pages/insights/pnl-dashboard";

export const metadata: Metadata = {
  title: "P&L dashboard · Isobar",
  description: "Every trading day at a glance.",
};

export default function PnlDashboardPage() {
  return <PnlDashboard />;
}
