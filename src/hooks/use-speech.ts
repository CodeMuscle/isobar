"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** The browser's speech recognition, where it has one (Chrome, Edge and Safari). Not in TypeScript's DOM types. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const ctor = (): RecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const speechSupported = () => ctor() !== null;

const MESSAGES: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this site. Allow it in the browser's site settings.",
  "service-not-allowed": "This browser doesn't allow speech recognition here.",
  "audio-capture": "No microphone was found.",
  network: "Speech recognition needs a connection.",
};

/**
 * One phrase at a time (`continuous: false`, push-to-talk) or listening until stopped (`continuous: true`,
 * hands-free wake word, restarted when the browser ends it). Interim words come as they're heard; the
 * final phrase is handed over the moment the browser settles on it.
 */
export function useSpeech({
  onFinal,
  onInterim,
  continuous = false,
}: {
  onFinal: (text: string) => void;
  onInterim?: (text: string) => void;
  continuous?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const want = useRef(false);
  const handlers = useRef({ onFinal, onInterim });
  useEffect(() => {
    handlers.current = { onFinal, onInterim };
  });

  const stop = useCallback(() => {
    want.current = false;
    rec.current?.abort();
    rec.current = null;
    setListening(false);
    handlers.current.onInterim?.("");
  }, []);

  const start = useCallback(() => {
    const C = ctor();
    if (!C) {
      setError("This browser has no speech recognition. Chrome, Edge and Safari do.");
      return;
    }
    rec.current?.abort();
    const r = new C();
    r.lang = navigator.language || "en-US";
    r.continuous = continuous;
    r.interimResults = true;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0]?.transcript ?? "";
        if (res.isFinal) {
          handlers.current.onInterim?.("");
          if (text.trim()) handlers.current.onFinal(text.trim());
        } else interim += text;
      }
      if (interim) handlers.current.onInterim?.(interim);
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      setError(MESSAGES[e.error] ?? `Speech recognition stopped (${e.error}).`);
      want.current = false;
    };
    r.onend = () => {
      if (rec.current !== r) return;
      // A continuous listener ends by itself after a pause; keep it going while it's wanted.
      if (want.current && continuous && document.visibilityState === "visible") {
        try {
          r.start();
          return;
        } catch {
          /* fall through */
        }
      }
      rec.current = null;
      want.current = false;
      setListening(false);
    };
    want.current = true;
    rec.current = r;
    setError(null);
    try {
      r.start();
      setListening(true);
    } catch {
      setError("Couldn't start the microphone.");
      want.current = false;
      rec.current = null;
    }
  }, [continuous]);

  useEffect(() => () => rec.current?.abort(), []);

  return { listening, error, start, stop };
}
