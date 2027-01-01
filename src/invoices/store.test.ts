import { describe, expect, it } from "vitest";
import { createDeliveryNotesService } from "../delivery-notes/store.js";
import { fakeDocuments } from "../documents/documents-fixture.js";
import type { DocumentConflict } from "../documents/errors.js";
import { SECRETS } from "../offers/offer-fixture.js";
import { OrderNotFound } from "../orders/errors.js";
import { createInvoicesService, type OrderInvoices } from "./store.js";

const TERMS = { deliveredOn: "2027-01-04", paymentDays: 14 };
const conflict = (reason: string) => expect.objectContaining({ name: "DocumentConflict", reason }) as DocumentConflict;

// An order with an offer approved, confirmed and delivered
async function delivered({ offerId = 1, quantities = [250], ...options }: Parameters<typeof fakeDocuments>[0] & { offerId?: number; quantities?: number[] } = {}) {
  const made = fakeDocuments(options);
  const notes = createDeliveryNotesService(made.db);
  const deliver = async () => notes.issue(12, { deliveryAddress: null }, (await notes.draft(12, 1)).version, 1);
  await made.approve(offerId, quantities);
  await made.confirm();
  await deliver();
  const service = createInvoicesService(made.db);
  return { ...made, service, deliver, issue: async () => service.issue(12, TERMS, (await service.draft(12, 1)).version, 1) };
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
