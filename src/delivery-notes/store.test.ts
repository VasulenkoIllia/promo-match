import { describe, expect, it } from "vitest";
import { fakeDocuments } from "../documents/documents-fixture.js";
import type { DocumentConflict } from "../documents/errors.js";
import { SECRETS } from "../offers/offer-fixture.js";
import { OrderNotFound } from "../orders/errors.js";
import { createDeliveryNotesService } from "./store.js";

const TERMS = { deliveryAddress: "Lager 5\n54321 Hafen" };
const conflict = (reason: string) => expect.objectContaining({ name: "DocumentConflict", reason }) as DocumentConflict;

// An order with an offer approved and, unless asked otherwise, confirmed
async function confirmed(options?: Parameters<typeof fakeDocuments>[0], isConfirmed = true) {
  const made = fakeDocuments(options);
  await made.approve(1, [250]);
  if (isConfirmed) await made.confirm(TERMS);
  const service = createDeliveryNotesService(made.db);
  return { ...made, service, issue: async (terms = TERMS) => service.issue(12, terms, (await service.draft(12, 1)).version, 1) };
}

describe("a delivery note", () => {
  it("takes the next number for the confirmation it delivers, with no price in it", async () => {
    const { service, state, issue } = await confirmed();
    expect(await service.draft(12, 1)).toMatchObject({
      confirmationNumber: "AB-1000", ...TERMS, products: [{ title: "Tasse", quantity: 250 }], missing: [], replaces: null, invoice: null,
    });
    expect(await issue()).toMatchObject({ id: 1, number: "LI-1000", confirmationNumber: "AB-1000", isReplaced: false });
    const [given] = state.notes;
    expect(given).toMatchObject({ orderId: 12, confirmationId: 1, number: "LI-1000", content: { ...TERMS, products: [{ quantity: 250 }] } });
    expect(Buffer.from(given?.pdf ?? []).subarray(0, 5).toString()).toBe("%PDF-");
    const content = JSON.stringify(given?.content);
    for (const secret of [...SECRETS, "1.80", "436.50", "519.44"]) expect(content).not.toContain(secret);
  });

  it("says where the offer has no address of the client, and is given all the same", async () => {
    const { service } = await confirmed();
    expect((await service.draft(12, 1)).isAddressMissing).toBe(false);
    const made = fakeDocuments();
    await made.approve(3, [100]);
    await made.confirm();
    const unaddressed = createDeliveryNotesService(made.db);
    const { isAddressMissing, version } = await unaddressed.draft(12, 1);
    expect(isAddressMissing).toBe(true);
    expect((await unaddressed.issue(12, { deliveryAddress: null }, version, 1)).number).toBe("LI-1000");
  });

  it("is given only after a confirmation of what is approved", async () => {
    const { service, state, approve, confirm } = await confirmed(undefined, false);
    const refused = async () => {
      await expect(service.draft(12, 1)).rejects.toEqual(conflict("not-confirmed"));
      await expect(service.issue(12, TERMS, "2027-01-02T10:00:00.000Z", 1)).rejects.toEqual(conflict("not-confirmed"));
      expect((await service.given(12)).isReady).toBe(false);
    };
    await refused();
    await confirm();
    expect((await service.given(12)).isReady).toBe(true);
    // Another quantity is approved: the confirmation is of the one before
    await approve(1, [100]);
    await refused();
    expect([state.notes.length, state.next.delivery_note]).toEqual([0, 1000]);
  });

  it("gives no second one to the same request sent again, nor for an approval changed since", async () => {
    const { service, state, approve, confirm } = await confirmed();
    const { version } = await service.draft(12, 1);
    await service.issue(12, TERMS, version, 1);
    await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("changed"));
    await approve(1, [250]);
    await confirm();
    await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("changed"));
    expect([state.notes.length, state.next.delivery_note]).toEqual([1, 1001]);
  });

  it("takes no number while something is missing, nor for a preview", async () => {
    const { service, state } = await confirmed();
    const { version } = await service.draft(12, 1);
    expect((await service.preview(12, TERMS, version, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    expect([state.notes.length, state.next.delivery_note, state.approval?.updatedAt.toISOString()]).toEqual([0, 1000, version]);
    for (const options of [{ seller: { name: null } }, { managerName: null }]) {
      const made = fakeDocuments(options);
      await made.approve(1, [250]);
      // Given while nothing was missing yet
      made.state.confirmations.push(...(await confirmed()).state.confirmations);
      const incomplete = createDeliveryNotesService(made.db);
      await expect(incomplete.issue(12, TERMS, (await incomplete.draft(12, 1)).version, 1)).rejects.toEqual(conflict("missing"));
      expect(made.state.next.delivery_note).toBe(1000);
    }
  });

  it("is replaced by the next one, which starts from its address until a newer confirmation names another", async () => {
    const { service, issue, confirm } = await confirmed();
    await issue({ deliveryAddress: "Lager 6\n54321 Hafen" });
    expect(await service.draft(12, 1)).toMatchObject({ deliveryAddress: "Lager 6\n54321 Hafen", replaces: "LI-1000" });
    await confirm({ deliveryAddress: "Lager 7\n54321 Hafen" });
    expect(await service.draft(12, 1)).toMatchObject({ deliveryAddress: "Lager 7\n54321 Hafen", confirmationNumber: "AB-1001" });
    await issue({ deliveryAddress: "Lager 7\n54321 Hafen" });
    expect((await service.given(12)).deliveryNotes).toMatchObject([
      { number: "LI-1001", confirmationNumber: "AB-1001", isReplaced: false }, { number: "LI-1000", confirmationNumber: "AB-1000", isReplaced: true },
    ]);
  });

  it("is out of date once something else is approved", async () => {
    const { service, issue, approve, confirm } = await confirmed();
    await issue();
    expect(await service.given(12)).toMatchObject({ isOutdated: false, isReady: true });
    await approve(2, [250]);
    expect(await service.given(12)).toMatchObject({ isOutdated: true, isReady: false });
    await confirm();
    expect(await service.given(12)).toMatchObject({ isOutdated: true, isReady: true });
    await issue();
    expect(await service.given(12)).toMatchObject({ isOutdated: false });
  });

  it("is of an order there is, with an offer approved", async () => {
    const service = createDeliveryNotesService(fakeDocuments().db);
    await expect(service.draft(12, 1)).rejects.toEqual(conflict("not-approved"));
    await expect(service.draft(13, 1)).rejects.toThrow(OrderNotFound);
    await expect(service.given(13)).rejects.toThrow(OrderNotFound);
  });
});
