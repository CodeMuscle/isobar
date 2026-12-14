/** Joins a path onto a base URL, keeping any path the base already has (unlike `new URL("/x", base)`). */
export function joinUrl(base: string, path: string): URL {
  const b = base.endsWith("/") ? base : `${base}/`;
  return new URL(path.replace(/^\/+/, ""), b);
}
