import type { Metadata } from "next";
import { UsdDxy } from "@/components/pages/usd-dxy";

export const metadata: Metadata = {
  title: "USD & DXY · Isobar",
  description: "The US dollar index as context for gold: trend, EMAs, RSI, levels, alerts and its link with gold.",
};

export default function Page() {
  return <UsdDxy />;
}
