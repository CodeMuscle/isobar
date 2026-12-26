import type { Metadata } from "next";
import { Config } from "@/components/pages/config";

export const metadata: Metadata = {
  title: "Keys & config · Isobar",
  description: "Every key, secret and variable Isobar uses, where each one goes, and whether the server has it.",
};

export default function Page() {
  return <Config />;
}
