import type { Metadata } from "next";
import { WhatIf } from "@/components/pages/insights/what-if";

export const metadata: Metadata = {
  title: "Rulebook what-if · Isobar",
  description: "Your real paper trades replayed under rules you choose.",
};

export default function WhatIfPage() {
  return <WhatIf />;
}
