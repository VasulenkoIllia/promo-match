import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPriceTimer } from "./price-timer.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the timer of the price orders", () => {
  it("runs at once when woken, and never twice at the same time", async () => {
    let end = () => {};
    const advanceAll = vi.fn(() => new Promise<void>((resolve) => {
      end = resolve;
    }));
    const timer = startPriceTimer({ advanceAll }, { error: vi.fn() }, 1000);
    timer.runNow();
    timer.runNow();
    await vi.advanceTimersByTimeAsync(1000);
    expect(advanceAll).toHaveBeenCalledOnce();
    end();
    await vi.advanceTimersByTimeAsync(1000);
    expect(advanceAll).toHaveBeenCalledTimes(2);
    end();
    await timer.stop();
    timer.runNow();
    expect(advanceAll).toHaveBeenCalledTimes(2);
  });

  it("logs a run that failed and goes on with the next", async () => {
    const error = vi.fn();
    const advanceAll = vi.fn(() => Promise.reject(new Error("down")));
    const timer = startPriceTimer({ advanceAll }, { error }, 1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(advanceAll).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(2);
    await timer.stop();
  });
});
