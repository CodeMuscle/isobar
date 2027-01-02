"use client";

import { useRouter } from "next/navigation";
import { z } from "zod";
import { NAV_ITEMS } from "@/components/shell/nav";
import { localStore } from "@/hooks/use-local";
import { themeStore } from "@/hooks/use-theme";
import { parseVoiceCommand, type VoiceCommand } from "@/lib/voice";

/** Voice preferences, on this device only. Hands-free listening is off until the owner turns it on. */
export const voiceStore = localStore("isobar.voice.v1", z.object({ wake: z.boolean() }), { wake: false });

const PAGES = NAV_ITEMS.map((p) => ({ href: p.href, label: p.label }));

export const parseSpoken = (text: string) => parseVoiceCommand(text, PAGES);

export interface VoiceHooks {
  newChat?: () => void;
  close?: () => void;
  cancel?: () => void;
}

/** Runs a command that needs no AI. Returns false for a question, which the caller sends to the agent. */
export function useVoiceActions() {
  const router = useRouter();
  return (cmd: VoiceCommand, hooks: VoiceHooks = {}): string | false => {
    switch (cmd.kind) {
      case "go":
        router.push(cmd.href);
        return `Opening ${cmd.label}`;
      case "theme":
        themeStore.set(cmd.theme);
        return `${cmd.theme[0].toUpperCase()}${cmd.theme.slice(1)} theme`;
      case "new-chat":
        hooks.newChat?.();
        return "New chat";
      case "close":
        hooks.close?.();
        return "Closed";
      case "cancel":
        hooks.cancel?.();
        return "Cancelled";
      case "ask":
        return false;
    }
  };
}
