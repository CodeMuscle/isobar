import type { Metadata } from "next";
import { MarketWeather } from "@/components/pages/insights/market-weather";

export const metadata: Metadata = {
  title: "Market weather · Isobar",
  description: "What kind of gold day it was, and which strategies suit it.",
};

export default function MarketWeatherPage() {
  return <MarketWeather />;
}
