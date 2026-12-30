import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPriceTimer } from "./price-timer.js";

const PACES = { goingMs: 1_000, restMs: 6_000 };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the timer of the price orders", () => {
  it("runs often while something is open, and seldom with nothing", async () => {
    const step = vi.fn(() => Promise.resolve(true));
    const timer = startPriceTimer(step, { error: vi.fn() }, PACES);
    await vi.advanceTimersByTimeAsync(999);
    expect(step).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(step).toHaveBeenCalledTimes(4);
    step.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(step).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(step).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledTimes(6);
    await timer.stop();
  });

  it("counts its pace from the start of a run, and follows a longer one at once, never beside it", async () => {
    let end: (isGoing: boolean) => void = () => {};
    const step = vi.fn(() => new Promise<boolean>((resolve) => {
      end = resolve;
    }));
    const timer = startPriceTimer(step, { error: vi.fn() }, PACES);
    timer.runNow();
    await vi.advanceTimersByTimeAsync(400);
    end(true);
    await vi.advanceTimersByTimeAsync(599);
    expect(step).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(step).toHaveBeenCalledTimes(2);
    end(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(step).toHaveBeenCalledTimes(3);
    end(false);
    await timer.stop();
  });

  it("runs at once when woken, and again after a run it was woken in the middle of", async () => {
    let end: (isGoing: boolean) => void = () => {};
    const step = vi.fn(() => new Promise<boolean>((resolve) => {
      end = resolve;
    }));
    const timer = startPriceTimer(step, { error: vi.fn() }, PACES);
    timer.runNow();
    timer.runNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(step).toHaveBeenCalledOnce();
    timer.runNow();
    // It had read the open orders before the one it was woken for was made
    end(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(step).toHaveBeenCalledTimes(2);
    end(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(step).toHaveBeenCalledTimes(2);
    await timer.stop();
    timer.runNow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(step).toHaveBeenCalledTimes(2);
  });

  it("logs a run that failed and goes on at the pace of rest", async () => {
    const error = vi.fn();
    const step = vi.fn(() => Promise.reject(new Error("down")));
    const timer = startPriceTimer(step, { error }, PACES);
    await vi.advanceTimersByTimeAsync(6_999);
    expect(step).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(2);
    await timer.stop();
  });

  it("waits for the last run on stop", async () => {
    let end: (isGoing: boolean) => void = () => {};
    const timer = startPriceTimer(() => new Promise((resolve) => { end = resolve; }), { error: vi.fn() }, PACES);
    timer.runNow();
    await vi.advanceTimersByTimeAsync(0);
    let isStopped = false;
    const stopped = timer.stop().then(() => { isStopped = true; });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(isStopped).toBe(false);
    end(true);
    await stopped;
  });
});
