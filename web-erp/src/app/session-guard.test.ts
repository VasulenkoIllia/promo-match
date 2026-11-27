import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/core/api";
import { guarded, nextSession, setExpiredListener } from "./session-guard";

const unauthorized = () => new ApiError({ kind: "status", status: 401, detail: "sign in first" });

function deferred<T>() {
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((_resolve, rejectWith) => {
    reject = rejectWith;
  });
  return { promise, reject };
}

describe("guarded", () => {
  afterEach(() => setExpiredListener(() => undefined));

  it("ends the session on screen on a 401 of its own call, once", async () => {
    const expired = vi.fn();
    setExpiredListener(expired);
    const first = guarded(() => Promise.reject(unauthorized()));
    const second = guarded(() => Promise.reject(unauthorized()));
    await expect(first).rejects.toBeInstanceOf(ApiError);
    await expect(second).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("leaves a new session alone when a call of the one before answers 401 late", async () => {
    const expired = vi.fn();
    setExpiredListener(expired);
    const late = deferred<never>();
    const call = guarded(() => late.promise);
    nextSession();
    late.reject(unauthorized());
    await expect(call).rejects.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
  });

  it("passes other failures on without ending the session", async () => {
    const expired = vi.fn();
    setExpiredListener(expired);
    const forbidden = new ApiError({ kind: "status", status: 403, detail: null });
    await expect(guarded(() => Promise.reject(forbidden))).rejects.toBe(forbidden);
    await expect(guarded(() => Promise.reject(new ApiError({ kind: "network" })))).rejects.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
  });
});
