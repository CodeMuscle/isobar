import type { Metadata } from "next";
import { Alerts } from "@/components/pages/alerts";

export const metadata: Metadata = {
  title: "Alert center · Isobar",
  description: "Alert history, alert conditions and Telegram delivery.",
};

export default function Page() {
  return <Alerts />;
}
