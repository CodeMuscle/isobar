import type { Metadata } from "next";
import { FedWatch } from "@/components/pages/fed-watch";

export const metadata: Metadata = {
  title: "News & Fed watch · Isobar",
  description: "Why gold is moving: live headlines tagged by driver, the dollar and yields, and the Fed's calendar.",
};

export default function Page() {
  return <FedWatch />;
}
