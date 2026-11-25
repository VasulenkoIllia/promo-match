// A fixed window per key, in the memory of the process: the app runs as one replica (docs/deployment.md), and a restart
// starts the counts over, as it does the daily budgets
const MS_IN_SECOND = 1000;
// Keys may come from anyone (a login, an address): past this the oldest window goes, so the memory stays bounded (some
// 15 MB). Turning new keys away instead would let a flood from many addresses close sign-in for everyone; pushing a live
// window out costs a flood this many attempts, from thousands of addresses, for one more round of a login's guesses.
const MAX_KEYS = 100_000;

interface Window {
  count: number;
  endsAtMs: number;
}

export class RateLimiter {
  // In the order they began: windows are of one length, so the first ones are the first to end
  #windows = new Map<string, Window>();

  constructor(readonly limit: number, readonly windowMs: number, readonly now: () => number = Date.now) {}

  // Counts an attempt before it is made, so parallel ones cannot slip past. Null: go on; a number: refused, the seconds
  // until the window ends.
  take(key: string): number | null {
    const now = this.now();
    const window = this.#windows.get(key);
    if (window && window.endsAtMs > now) {
      if (window.count >= this.limit) return Math.ceil((window.endsAtMs - now) / MS_IN_SECOND);
      window.count += 1;
      return null;
    }
    this.#windows.delete(key);
    this.#makeRoom(now);
    this.#windows.set(key, { count: 1, endsAtMs: now + this.windowMs });
    return null;
  }

  // The wait take would answer now, without counting an attempt: null while the key has room
  wait(key: string): number | null {
    const now = this.now();
    const window = this.#windows.get(key);
    if (!window || window.endsAtMs <= now || window.count < this.limit) return null;
    return Math.ceil((window.endsAtMs - now) / MS_IN_SECOND);
  }

  reset(key: string): void {
    this.#windows.delete(key);
  }

  #makeRoom(now: number): void {
    for (const [key, window] of this.#windows) {
      if (window.endsAtMs > now && this.#windows.size < MAX_KEYS) return;
      this.#windows.delete(key);
    }
  }
}

// Limiters asked in order, each only when the ones before let the attempt go: an attempt refused by the first does not
// count against the next. 0 lets it go on, otherwise the seconds of the refusing one's wait.
export function firstWait(takes: (() => number | null)[]): number {
  for (const take of takes) {
    const wait = take();
    if (wait !== null) return wait;
  }
  return 0;
}
