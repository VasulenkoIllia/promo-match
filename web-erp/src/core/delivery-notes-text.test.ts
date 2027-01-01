import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { deliveryNoteErrorOf } from "./delivery-notes-text";
import { wordsIn } from "./words-fixture";

const words = await wordsIn("uk");

describe("deliveryNoteErrorOf", () => {
  const failed = (status: number, detail: string | null) => deliveryNoteErrorOf(new ApiError({ kind: "status", status, detail }));
  it("has words for each reason, without the server's own line", () => {
    for (const reason of ["not-approved: approve an offer first", "not-confirmed: give a confirmation first", "missing: no-seller", "changed: read again"]) {
      expect(failed(409, reason).detail).toBeNull();
    }
    expect(failed(409, "not-confirmed: give a confirmation first").message(words)).toContain("підтвердження");
    expect(failed(400, "deliveryAddress: at most 8 lines").detail).toBeNull();
    expect(failed(400, "body must be object").detail).toBe("body must be object");
  });
});
