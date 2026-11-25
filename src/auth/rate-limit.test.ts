import { describe, expect, it } from "vitest";
import { firstWait, RateLimiter } from "./rate-limit.js";

function clockAt(startMs = 0) {
  const clock = { ms: startMs };
  return { clock, now: () => clock.ms };
}

describe("RateLimiter", () => {
  it("lets the limit through, then says how many seconds are left", () => {
    const { clock, now } = clockAt();
    const limiter = new RateLimiter(2, 60_000, now);
    expect(limiter.take("a")).toBeNull();
    expect(limiter.take("a")).toBeNull();
    clock.ms = 20_500;
    expect(limiter.take("a")).toBe(40);
  });

  it("starts over when the window ends", () => {
    const { clock, now } = clockAt();
    const limiter = new RateLimiter(1, 60_000, now);
    limiter.take("a");
    clock.ms = 60_000;
    expect(limiter.take("a")).toBeNull();
  });

  it("tells the wait of a key at its limit without counting, and none while it has room", () => {
    const { clock, now } = clockAt();
    const limiter = new RateLimiter(2, 60_000, now);
    expect(limiter.wait("a")).toBeNull();
    limiter.take("a");
    expect(limiter.wait("a")).toBeNull();
    limiter.take("a");
    clock.ms = 30_000;
    expect(limiter.wait("a")).toBe(30);
    expect(limiter.wait("a")).toBe(30);
    clock.ms = 60_000;
    expect(limiter.wait("a")).toBeNull();
    expect(limiter.take("a")).toBeNull();
  });

  it("counts each key apart, and reset clears one", () => {
    const limiter = new RateLimiter(1, 60_000, clockAt().now);
    limiter.take("a");
    expect(limiter.take("b")).toBeNull();
    expect(limiter.take("a")).not.toBeNull();
    limiter.reset("a");
    expect(limiter.take("a")).toBeNull();
  });

  it("does not grow past 100 000 keys: the oldest window goes, and a new key is never turned away for room", () => {
    const { clock, now } = clockAt();
    const limiter = new RateLimiter(1, 60_000, now);
    limiter.take("victim");
    limiter.take("second");
    clock.ms = 1000;
    let refused = 0;
    for (let index = 0; index < 99_999; index += 1) if (limiter.take(`key${index}`) !== null) refused += 1;
    expect(refused).toBe(0);
    // The 100 001st key pushed the oldest window out; the next one is still counted
    expect(limiter.take("second")).toBe(59);
    expect(limiter.take("victim")).toBeNull();
  });
});

describe("firstWait", () => {
  it("asks the limiters in order and stops at the first refusal", () => {
    const asked: string[] = [];
    const take = (name: string, wait: number | null) => () => {
      asked.push(name);
      return wait;
    };
    expect(firstWait([take("address", null), take("pair", 30), take("login", null)])).toBe(30);
    expect(asked).toEqual(["address", "pair"]);
    expect(firstWait([take("address", null), take("login", null)])).toBe(0);
  });
});
