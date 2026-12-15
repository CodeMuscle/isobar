"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * Shown in place of a page that hit an error in the browser, inside the app shell, so the sidebar
 * and live prices stay up and the page can be retried without a full reload.
 */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto grid max-w-[640px] gap-3 px-6 py-12 @max-[640px]:px-4" role="alert">
      <h1 className="m-0 text-[22px] font-semibold">This page hit a problem</h1>
      <p className="text-muted-foreground m-0 text-[14px]">
        Something on this page failed in your browser. Your paper account and settings are safe. Trying again usually
        fixes it; if it keeps happening, the message below says what failed.
      </p>
      {message && (
        <p className="bg-muted text-muted-foreground m-0 rounded-lg border px-3 py-2 text-xs break-words">{message}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => retry()}
          className="bg-primary text-primary-foreground min-h-11 rounded-[10px] px-4 text-[14px] font-medium"
        >
          Try again
        </button>
        <Link
          href="/"
          className="text-foreground inline-flex min-h-11 items-center rounded-[10px] border px-4 text-[14px] no-underline"
        >
          Gold overview
        </Link>
      </div>
    </div>
  );
}
