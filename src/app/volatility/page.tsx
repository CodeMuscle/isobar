import type { Metadata } from "next";
import { Volatility } from "@/components/pages/volatility";

export const metadata: Metadata = {
  title: "Volatility · Isobar",
  description: "Gold's ATR, average daily range, historical volatility, live spread and fast-market checks.",
};

export default function Page() {
  return <Volatility />;
}
