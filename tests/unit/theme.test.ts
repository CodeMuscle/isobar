import { describe, expect, it } from "vitest";
import { resolveTheme, THEME_KEY, THEME_SCRIPT } from "@/lib/theme";

/** Runs the pre-paint script against a stand-in page and returns the classes it leaves on <html>. */
function runScript(saved: string | null, systemLight: boolean) {
  const classes = new Set(["dark", "font"]);
  const env = {
    localStorage: { getItem: (k: string) => (k === THEME_KEY ? saved : null) },
    matchMedia: () => ({ matches: systemLight }),
    document: {
      documentElement: {
        classList: {
          remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
          add: (c: string) => classes.add(c),
        },
      },
    },
  };
  new Function("localStorage", "matchMedia", "document", THEME_SCRIPT)(env.localStorage, env.matchMedia, env.document);
  return [...classes].sort();
}

describe("theme", () => {
  it("resolves System from the device setting", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("sets the class before paint from the saved choice or the device", () => {
    expect(runScript(JSON.stringify("light"), false)).toEqual(["font", "light"]);
    expect(runScript(JSON.stringify("dark"), true)).toEqual(["dark", "font"]);
    expect(runScript(JSON.stringify("system"), true)).toEqual(["font", "light"]);
    expect(runScript(null, false)).toEqual(["dark", "font"]);
    // No saved choice is dark even on a light device: dark is the default.
    expect(runScript(null, true)).toEqual(["dark", "font"]);
    expect(runScript(JSON.stringify("system"), false)).toEqual(["dark", "font"]);
    expect(runScript("not json", true)).toEqual(["dark", "font"]);
  });
});
