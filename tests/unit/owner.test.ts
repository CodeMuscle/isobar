import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ISOBAR_PASSPHRASE", "correct horse battery staple");
const { clientOf, passphraseLocked, passphraseOk, requireOwner, resetOwnerLockout } = await import("@/server/owner");

const req = (ip: string, pass: string) =>
  new Request("http://x/api/owner", { headers: { "x-forwarded-for": `${ip}, 10.0.0.1`, "x-isobar-passphrase": pass } });

describe("owner passphrase lockout", () => {
  beforeEach(() => resetOwnerLockout());

  it("takes the first x-forwarded-for address as the visitor", () => {
    expect(clientOf(req("203.0.113.7", "x"))).toBe("203.0.113.7");
    expect(clientOf(new Request("http://x/"))).toBe("unknown");
  });

  it("locks out a visitor after 10 wrong passphrases, but not the owner elsewhere", () => {
    for (let i = 0; i < 10; i++) expect(requireOwner(req("203.0.113.7", "guess"))?.status).toBe(401);
    expect(requireOwner(req("203.0.113.7", "correct horse battery staple"))?.status).toBe(429);
    expect(requireOwner(req("198.51.100.2", "correct horse battery staple"))).toBeNull();
  });

  it("still caps wrong passphrases from many addresses together", () => {
    for (let i = 0; i < 100; i++) passphraseOk("guess", `192.0.2.${i}`);
    expect(passphraseLocked(Date.now(), "198.51.100.2")).toBe(true);
    expect(requireOwner(req("198.51.100.2", "correct horse battery staple"))?.status).toBe(429);
  });

  it("forgets wrong passphrases after 10 minutes", () => {
    const t = Date.now();
    for (let i = 0; i < 10; i++) passphraseOk("guess", "203.0.113.7", t);
    expect(passphraseLocked(t, "203.0.113.7")).toBe(true);
    expect(passphraseLocked(t + 10 * 60_000, "203.0.113.7")).toBe(false);
  });
});
