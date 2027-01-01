import { describe, expect, it } from "vitest";
import { createDeliveryNotesService } from "../delivery-notes/store.js";
import { fakeDocuments } from "../documents/documents-fixture.js";
import type { DocumentConflict } from "../documents/errors.js";
import { SECRETS } from "../offers/offer-fixture.js";
import { OrderNotFound } from "../orders/errors.js";
import { createInvoicesService, type OrderInvoices } from "./store.js";

const TERMS = { deliveredOn: "2027-01-04", paymentDays: 14 };
const PART = { percent: 60, deliveredOn: "2027-01-20", paymentDays: 14 };
const conflict = (reason: string) => expect.objectContaining({ name: "DocumentConflict", reason }) as DocumentConflict;

type Options = Parameters<typeof fakeDocuments>[0] & { offerId?: number; quantities?: number[] };

// An order with an offer approved and confirmed
async function confirmed({ offerId = 1, quantities = [250], ...options }: Options = {}) {
  const made = fakeDocuments(options);
  const notes = createDeliveryNotesService(made.db);
  const service = createInvoicesService(made.db);
  await made.approve(offerId, quantities);
  await made.confirm();
  return {
    ...made, service, notes,
    deliver: async () => notes.issue(12, { deliveryAddress: null }, (await notes.draft(12, 1)).version, 1),
    ask: async (terms: Partial<typeof PART> = {}) => service.prepayment.issue(12, { ...PART, ...terms }, (await service.prepayment.draft(12, 1)).version, 1),
    issue: async () => service.issue(12, TERMS, (await service.draft(12, 1)).version, 1),
  };
}

// And delivered
async function delivered(options: Options = {}) {
  const made = await confirmed(options);
  await made.deliver();
  return made;
}

describe("an invoice", () => {
  it("takes the next number for the delivery note it is made of, with nothing of our costs in it", async () => {
    const { service, state, issue } = await delivered();
    expect(await service.draft(12, 1)).toMatchObject({
      deliveryNoteNumber: "LI-1000", deliveredOn: "2027-01-05", paymentDays: 14, missing: [], isAddressMissing: false, sum: { gross: "519.44" },
    });
    expect(await issue()).toMatchObject({ id: 1, number: "RE-1000", deliveryNoteNumber: "LI-1000", gross: "519.44", state: "unpaid", left: "519.44", payments: [] });
    const [given] = state.invoices;
    expect(given).toMatchObject({ orderId: 12, deliveryNoteId: 1, number: "RE-1000", gross: "519.44", content: { clientNumber: "1000", sum: { gross: "519.44" } } });
    expect((given?.dueOn.getTime() ?? 0) - (given?.issuedOn.getTime() ?? 0)).toBe(14 * 86_400_000);
    expect(Buffer.from(given?.pdf ?? []).subarray(0, 5).toString()).toBe("%PDF-");
    const content = JSON.stringify(given?.content);
    for (const secret of SECRETS) expect(content).not.toContain(secret);
  });

  it("is one an order: the same request sent again gives no second number", async () => {
    const { service, state, issue } = await delivered();
    const { version } = await service.draft(12, 1);
    await issue();
    for (const again of [service.issue(12, TERMS, version, 1), service.preview(12, TERMS, version, 1), service.draft(12, 1)]) {
      await expect(again).rejects.toEqual(conflict("invoiced"));
    }
    expect([state.invoices.length, state.next.invoice]).toEqual([1, 1001]);
    expect(await service.given(12)).toMatchObject({ isReady: false, isOutdated: false, invoices: [{ number: "RE-1000" }] });
  });

  it("is given only after a delivery note of what is approved, of the version seen", async () => {
    const { service, state, approve, confirm, deliver } = await delivered();
    const { version } = await service.draft(12, 1);
    expect((await service.given(12)).isReady).toBe(true);
    await approve(1, [100]);
    await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("not-delivered"));
    await confirm();
    // The newest note is of the quantity before
    await expect(service.draft(12, 1)).rejects.toEqual(conflict("not-delivered"));
    expect((await service.given(12)).isReady).toBe(false);
    await deliver();
    await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("changed"));
    expect([state.invoices.length, state.next.invoice]).toEqual([0, 1000]);
  });

  it("takes no number without the tax number, the address and the IBAN it has to name, nor for a preview", async () => {
    for (const seller of [{ vatId: null, taxNumber: null }, { city: null }, { iban: null }]) {
      const { service, state } = await delivered({ seller });
      const { version, missing } = await service.draft(12, 1);
      expect(missing).toHaveLength(1);
      await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("missing"));
      expect(state.next.invoice).toBe(1000);
    }
    const { service, state } = await delivered();
    const { version } = await service.draft(12, 1);
    expect((await service.preview(12, TERMS, version, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    expect([state.invoices.length, state.next.invoice]).toEqual([0, 1000]);
  });

  it("asks a person for prices with VAT, and says where the offer has no address of theirs", async () => {
    const { service } = await delivered({ offerId: 3, quantities: [100] });
    expect(await service.draft(12, 1)).toMatchObject({ isPerson: true, isAddressMissing: true, sum: { net: "194.00", vat: "36.86", gross: "230.86" } });
  });

  it("is out of date once something else is approved", async () => {
    const { service, issue, approve } = await delivered();
    await issue();
    await approve(2, [250]);
    expect(await service.given(12)).toMatchObject({ isOutdated: true, isReady: false });
  });

  it("is of an order there is, with an offer approved", async () => {
    const service = createInvoicesService(fakeDocuments().db);
    await expect(service.draft(12, 1)).rejects.toEqual(conflict("not-approved"));
    await expect(service.given(13)).rejects.toThrow(OrderNotFound);
  });
});

describe("an invoice before the delivery", () => {
  it("is of the percent asked for, of the confirmation, and takes the next number of all the invoices", async () => {
    const { service, state, ask } = await confirmed();
    expect(await service.given(12)).toMatchObject({ invoices: [], isReady: false, isPrepaymentReady: true });
    const draft = await service.prepayment.draft(12, 1);
    expect(draft).toMatchObject({ confirmationNumber: "AB-1000", percent: 60, paymentDays: 14, missing: [], sum: { gross: "519.44" } });
    expect(draft.parts[59]).toEqual({ net: "261.90", vat: "49.76", gross: "311.66" });
    expect(await ask()).toMatchObject({
      id: 1, kind: "prepayment", number: "RE-1000", confirmationNumber: "AB-1000", deliveryNoteNumber: null, percent: 60, gross: "311.66", state: "unpaid", left: "311.66",
    });
    const [given] = state.invoices;
    expect(given).toMatchObject({ orderId: 12, kind: "prepayment", confirmationId: 1, gross: "311.66", content: { percent: 60, deliveredOn: "2027-01-20" } });
    expect(given).not.toHaveProperty("deliveryNoteId");
    expect(Buffer.from(given?.pdf ?? []).subarray(0, 5).toString()).toBe("%PDF-");
    for (const secret of SECRETS) expect(JSON.stringify(given?.content)).not.toContain(secret);
    expect(await service.given(12)).toMatchObject({ isReady: false, isPrepaymentReady: false, isOutdated: false });
  });

  it("is one an order: the same request sent again gives no second number", async () => {
    const { service, state, ask } = await confirmed();
    const { version } = await service.prepayment.draft(12, 1);
    await ask();
    for (const again of [service.prepayment.issue(12, PART, version, 1), service.prepayment.preview(12, PART, version, 1), service.prepayment.draft(12, 1)]) {
      await expect(again).rejects.toEqual(conflict("prepaid"));
    }
    expect([state.invoices.length, state.next.invoice]).toEqual([1, 1001]);
  });

  it("is given only after a confirmation of what is approved, of the version seen, and not after the invoice of the whole", async () => {
    const { service, state, approve, confirm, deliver, issue } = await confirmed();
    const { version } = await service.prepayment.draft(12, 1);
    await approve(1, [100]);
    await expect(service.prepayment.draft(12, 1)).rejects.toEqual(conflict("not-confirmed"));
    expect((await service.given(12)).isPrepaymentReady).toBe(false);
    await confirm();
    await expect(service.prepayment.issue(12, PART, version, 1)).rejects.toEqual(conflict("changed"));
    expect([state.invoices.length, state.next.invoice]).toEqual([0, 1000]);
    await deliver();
    await issue();
    await expect(service.prepayment.draft(12, 1)).rejects.toEqual(conflict("invoiced"));
  });

  it("takes no number for a preview, without the IBAN, nor for a percent that comes to nothing", async () => {
    const { service, state } = await confirmed();
    const { version } = await service.prepayment.draft(12, 1);
    expect((await service.prepayment.preview(12, PART, version, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    const poor = await confirmed({ seller: { iban: null } });
    await expect(poor.ask()).rejects.toEqual(conflict("missing"));
    const free = await confirmed({ offerId: 6, quantities: [1] });
    await expect(free.ask({ percent: 10 })).rejects.toMatchObject({ name: "DocumentInputError" });
    expect([state, poor.state, free.state].map(({ next, invoices }) => [next.invoice, invoices.length])).toEqual([[1000, 0], [1000, 0], [1000, 0]]);
  });
});

describe("a final invoice", () => {
  it("asks for what is left, and the two come to the whole sum", async () => {
    const { service, state, ask, deliver, issue, notes } = await confirmed();
    await ask();
    await deliver();
    // The one before the delivery names no delivery note: another note may be given beside it without a word
    expect((await notes.draft(12, 1)).invoice).toBeNull();
    expect(await service.given(12)).toMatchObject({ isReady: true, isPrepaymentReady: false });
    await service.addPayment(1, { amount: "300.00", paidOn: "2027-01-03", note: null }, "0.00");
    expect(await service.draft(12, 1)).toMatchObject({
      sum: { gross: "519.44" }, left: { net: "174.60", vat: "33.18", gross: "207.78" },
      prepayment: { number: "RE-1000", percent: 60, state: "partly", left: "11.66", sum: { gross: "311.66" } },
    });
    expect(await issue()).toMatchObject({
      id: 2, kind: "final", number: "RE-1001", deliveryNoteNumber: "LI-1000", confirmationNumber: "AB-1000", prepaymentNumber: "RE-1000", percent: null, gross: "207.78", state: "unpaid",
    });
    expect(state.invoices[1]).toMatchObject({ kind: "final", deliveryNoteId: 1, gross: "207.78", content: { sum: { gross: "519.44" }, left: { gross: "207.78" } } });
    expect(await service.given(12)).toMatchObject({ isReady: false, isPrepaymentReady: false, invoices: [{ number: "RE-1001" }, { number: "RE-1000", left: "11.66" }] });
    await expect(service.draft(12, 1)).rejects.toEqual(conflict("invoiced"));
    await expect(service.prepayment.draft(12, 1)).rejects.toEqual(conflict("invoiced"));
  });

  it("leaves nothing to pay after the whole sum was asked for before, paid or not", async () => {
    const { service, ask, deliver, issue } = await confirmed({ offerId: 3, quantities: [100] });
    await ask({ percent: 100 });
    await deliver();
    expect(await service.draft(12, 1)).toMatchObject({ prepayment: { state: "unpaid", left: "230.86" } });
    expect(await issue()).toMatchObject({ kind: "final", gross: "0.00", state: "nothing", left: "0.00" });
  });

  it("takes what was asked for off the sum of another offer approved since", async () => {
    const { service, state, ask, approve, confirm, deliver, issue } = await confirmed();
    await ask();
    await approve(2, [250]);
    expect(await service.given(12)).toMatchObject({ isOutdated: true });
    await confirm();
    await deliver();
    expect(await issue()).toMatchObject({ kind: "final", confirmationNumber: "AB-1001", gross: "178.92" });
    expect(state.invoices.map(({ gross }) => gross)).toEqual(["311.66", "178.92"]);
  });

  it("names the confirmation that counts, not one replaced since the delivery note", async () => {
    const { service, ask, confirm, deliver, issue } = await confirmed();
    await deliver();
    await confirm({ deliveryAddress: "Lager 2\n20095 Hamburg" });
    expect(await ask()).toMatchObject({ confirmationNumber: "AB-1001" });
    expect(await issue()).toMatchObject({ kind: "final", confirmationNumber: "AB-1001", deliveryNoteNumber: "LI-1000" });
    expect((await service.given(12)).invoices.map(({ confirmationNumber }) => confirmationNumber)).toEqual(["AB-1001", "AB-1001"]);
  });

  it("names that of the delivery note where the newest confirmation is of another offer", async () => {
    const { approve, confirm, deliver, issue } = await confirmed();
    await deliver();
    await approve(2, [250]);
    await confirm();
    await approve(1, [250]);
    expect(await issue()).toMatchObject({ confirmationNumber: "AB-1000", deliveryNoteNumber: "LI-1000" });
  });

  it("is not given where the prepayment is more than the whole, or of another client or VAT", async () => {
    for (const [offerId, quantities, percent, reason] of [
      [1, [100], 60, "prepayment-exceeds"], [4, [250], 10, "prepayment-differs"], [5, [250], 10, "prepayment-differs"],
    ] as const) {
      const { service, state, ask, approve, confirm, deliver } = await confirmed();
      const { version } = await service.prepayment.draft(12, 1);
      await ask({ percent });
      await approve(offerId, [...quantities]);
      await confirm();
      await deliver();
      for (const refused of [service.draft(12, 1), service.preview(12, TERMS, version, 1), service.issue(12, TERMS, version, 1)]) await expect(refused).rejects.toEqual(conflict(reason));
      expect([state.invoices.length, state.next.invoice]).toEqual([1, 1001]);
    }
  });
});

describe("the payments of an invoice", () => {
  // Of the one payment there is
  const versionOf = (state: OrderInvoices): string => state.invoices[0]?.payments[0]?.version ?? "";
  const payment = (amount: string, note: string | null = null) => ({ amount, paidOn: "2027-01-03", note });

  async function invoiced() {
    const made = await delivered();
    await made.issue();
    return made;
  }

  it("are counted together: a part, the rest, and more than it asks for", async () => {
    const { service } = await invoiced();
    const { paymentId, state } = await service.addPayment(1, payment("200.00", "Anzahlung"), "0.00");
    expect([paymentId, state.invoices[0]]).toMatchObject([1, {
      state: "partly", paid: "200.00", left: "319.44", payments: [{ id: 1, amount: "200.00", paidOn: "2027-01-03", note: "Anzahlung" }],
    }]);
    expect((await service.addPayment(1, payment("319.44"), "200.00")).state.invoices[0]).toMatchObject({ state: "paid", left: "0.00", overpaid: "0.00" });
    expect((await service.addPayment(1, payment("0.56"), "519.44")).state.invoices[0]).toMatchObject({ state: "overpaid", paid: "520.00", left: "0.00", overpaid: "0.56" });
  });

  it("are written once where the same one is sent again", async () => {
    const { service, state } = await invoiced();
    await service.addPayment(1, payment("200.00"), "0.00");
    await expect(service.addPayment(1, payment("200.00"), "0.00")).rejects.toEqual(conflict("changed"));
    expect(state.payments).toHaveLength(1);
    // Another one of the same sum and day is one more, once the first is seen
    expect((await service.addPayment(1, payment("200"), "200")).state.invoices[0]).toMatchObject({ paid: "400.00" });
  });

  it("are corrected and removed, those of this invoice alone", async () => {
    const { service, state } = await invoiced();
    const at = { invoiceId: 1, paymentId: 1 };
    const added = versionOf((await service.addPayment(1, payment("519.44"), "0.00")).state);
    const changed = await service.changePayment(at, payment("51.94"), added);
    expect(changed.invoices[0]).toMatchObject({ state: "partly", left: "467.50" });
    for (const other of [{ invoiceId: 1, paymentId: 2 }, { invoiceId: 2, paymentId: 1 }]) {
      await expect(service.changePayment(other, payment("1.00"), added)).rejects.toMatchObject({ name: "DocumentNotFound" });
      await expect(service.removePayment(other, added)).rejects.toMatchObject({ name: "DocumentNotFound" });
    }
    await expect(service.addPayment(2, payment("1.00"), "0.00")).rejects.toMatchObject({ name: "DocumentNotFound" });
    expect((await service.removePayment(at, versionOf(changed))).invoices[0]).toMatchObject({ state: "unpaid", paid: "0.00", payments: [] });
    expect(state.payments).toEqual([]);
  });

  it("are never changed or removed over a correction the user has not seen", async () => {
    const { service } = await invoiced();
    const at = { invoiceId: 1, paymentId: 1 };
    const seen = versionOf((await service.addPayment(1, payment("500.00"), "0.00")).state);
    await service.changePayment(at, payment("150.00"), seen);
    await expect(service.changePayment(at, payment("500.00", "Bar"), seen)).rejects.toEqual(conflict("changed"));
    await expect(service.removePayment(at, seen)).rejects.toEqual(conflict("changed"));
    expect((await service.given(12)).invoices[0]).toMatchObject({ paid: "150.00", payments: [{ amount: "150.00", note: null }] });
  });

  it("are a hundred at the most", async () => {
    const { service } = await invoiced();
    for (let count = 0; count < 100; count += 1) await service.addPayment(1, payment("1.00"), String(count));
    await expect(service.addPayment(1, payment("1.00"), "100")).rejects.toEqual(conflict("full"));
  });
});
