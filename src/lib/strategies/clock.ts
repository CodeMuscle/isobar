import { tzOffsetMs } from "../sessions";

const NY = "America/New_York";
const cache = new Map<number, number>();

/** New York's UTC offset at epoch second `t`, cached per hour (DST only changes on the hour). */
function nyOffsetSec(t: number): number {
  const hour = Math.floor(t / 3600);
  let off = cache.get(hour);
  if (off === undefined) {
    off = tzOffsetMs(hour * 3_600_000, NY) / 1000;
    if (cache.size > 5000) cache.clear();
    cache.set(hour, off);
  }
  return off;
}

/** New York wall clock for epoch second `t`: minutes since local midnight and a day key. */
export function nyClock(t: number) {
  const local = t + nyOffsetSec(t);
  const day = Math.floor(local / 86_400);
  const minute = Math.floor((local - day * 86_400) / 60);
  return { day, minute, weekday: (day + 4) % 7 };
}

/** Epoch second of New York local `minute` on local `day` (as from nyClock). */
export function nyTime(day: number, minute: number): number {
  const guess = day * 86_400 + minute * 60;
  return guess - nyOffsetSec(guess - nyOffsetSec(guess));
}

export const hm = (h: number, m = 0) => h * 60 + m;

/** ICT kill zones, New York time. */
export const KILL_ZONES = [
  { name: "Asian kill zone", from: hm(20), to: hm(24) },
  { name: "London kill zone", from: hm(2), to: hm(5) },
  { name: "New York AM kill zone", from: hm(7), to: hm(10) },
  { name: "London close", from: hm(10), to: hm(12) },
] as const;

/** ICT Silver Bullet hours, New York time. */
export const SILVER_BULLETS = [
  { name: "London Silver Bullet", from: hm(3), to: hm(4) },
  { name: "AM Silver Bullet", from: hm(10), to: hm(11) },
  { name: "PM Silver Bullet", from: hm(14), to: hm(15) },
] as const;

export const inWindow = (minute: number, w: { from: number; to: number }) => minute >= w.from && minute < w.to;
