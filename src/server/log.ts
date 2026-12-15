import "server-only";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

const threshold = () => LEVELS[(process.env.LOG_LEVEL as Level) ?? "info"] ?? LEVELS.info;

/** Structured JSON logs. Never pass secrets in fields; redact() strips the API key from URLs. */
function emit(level: Level, scope: string, msg: string, fields?: Record<string, unknown>) {
  if (LEVELS[level] < threshold()) return;
  const line = JSON.stringify({
    t: new Date().toISOString(),
    level,
    scope,
    msg,
    ...fields,
  });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

export const logger = (scope: string) => ({
  debug: (m: string, f?: Record<string, unknown>) => emit("debug", scope, m, f),
  info: (m: string, f?: Record<string, unknown>) => emit("info", scope, m, f),
  warn: (m: string, f?: Record<string, unknown>) => emit("warn", scope, m, f),
  error: (m: string, f?: Record<string, unknown>) => emit("error", scope, m, f),
});

export const redact = (s: string) =>
  s.replace(/((?:apikey|token)=)[^&\s]+/gi, "$1***").replace(/\/bot\d+:[\w-]+/g, "/bot***");
