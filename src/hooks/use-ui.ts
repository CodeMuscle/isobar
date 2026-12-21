"use client";

import { z } from "zod";
import { localStore } from "./use-local";

/** Layout choices for this device. Not synced: a phone and a desktop want different layouts. */
export const sidebarStore = localStore("isobar.ui.v1", z.object({ sidebar: z.enum(["expanded", "compact"]) }), {
  sidebar: "expanded",
});
