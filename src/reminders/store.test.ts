import { describe, expect, it } from "vitest";
import { createDeliveryNotesService } from "../delivery-notes/store.js";
import { fakeDocuments } from "../documents/documents-fixture.js";
import { dayAfter, today } from "../documents/days.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import { createInvoicesService } from "../invoices/store.js";
import { SECRETS } from "../offers/offer-fixture.js";
import { createRemindersService } from "./store.js";

const conflict = (reason: string) => expect.objectContaining({ name: "DocumentConflict", reason }) as DocumentConflict;
const LEFT = "519.44";

// An order delivered, with its invoice; isLate: the last day to pay it was yesterday
async function invoiced({ isLate = true, ...options }: Parameters<typeof fakeDocuments>[0] & { isLate?: boolean } = {}) {
  const made = fakeDocuments(options);
  const notes = createDeliveryNotesService(made.db);
  const invoices = createInvoicesService(made.db);
  await made.approve(1, [250]);
  await made.confirm();
  await notes.issue(12, { deliveryAddress: null }, (await notes.draft(12, 1)).version, 1);
  await invoices.issue(12, { deliveredOn: today(), paymentDays: 14 }, (await invoices.draft(12, 1)).version, 1);
  const [invoice] = made.state.invoices;
  if (invoice && isLate) invoice.dueOn = new Date(dayAfter(today(), -1));
  return { ...made, invoices, service: createRemindersService(made.db), pay: (amount: string, paid = "0.00") => invoices.addPayment(1, { amount, paidOn: today(), note: null }, paid) };
}

describe("a reminder", () => {
  it("is numbered after its invoice, each next one after the one before it, and never with our costs", async () => {
    const { service, invoices, state } = await invoiced();
    expect((await invoices.given(12)).invoices[0]).toMatchObject({ isOverdue: true, reminders: [], nextReminder: 1 });
    const first = await service.issue(1, { level: 1, left: LEFT }, 1);
    expect(first).toMatchObject({ id: 1, number: "RE-1000-1", state: { invoices: [{ isOverdue: true, nextReminder: 2, reminders: [{ id: 1, level: 1, number: "RE-1000-1", issuedOn: today() }] }] } });
    expect((await service.issue(1, { level: 2, left: LEFT }, 1)).number).toBe("RE-1000-2");
    expect(state.reminders.map(({ level, content }) => [level, content.invoiceNumber, content.gross, content.paid, content.left])).toEqual([
      [1, "RE-1000", LEFT, "0.00", LEFT], [2, "RE-1000", LEFT, "0.00", LEFT],
    ]);
    for (const secret of SECRETS) expect(JSON.stringify(state.reminders.map(({ content }) => content))).not.toContain(secret);
    // It takes no number of the invoices
    expect(state.next.invoice).toBe(1001);
    expect((await service.file(2))?.number).toBe("RE-1000-2");
    expect((await service.file(2))?.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(await service.file(3)).toBeNull();
  });

  it("asks for what is left after the payments, as the user has seen it", async () => {
    const { service, state, pay } = await invoiced();
    await pay("300.00");
    await expect(service.issue(1, { level: 1, left: LEFT }, 1)).rejects.toEqual(conflict("changed"));
    await service.issue(1, { level: 1, left: "219.44" }, 1);
    expect(state.reminders[0]?.content).toMatchObject({ gross: LEFT, paid: "300.00", left: "219.44" });
  });

  it("is given once: the same request sent again gives no second one", async () => {
    const { service, state } = await invoiced();
    await service.issue(1, { level: 1, left: LEFT }, 1);
    for (const again of [service.issue(1, { level: 1, left: LEFT }, 1), service.preview(1, { level: 1, left: LEFT }, 1), service.issue(1, { level: 3, left: LEFT }, 1)]) {
      await expect(again).rejects.toEqual(conflict("changed"));
    }
    expect(state.reminders).toHaveLength(1);
  });

  it("is given only once the last day to pay is past, and not of an invoice paid", async () => {
    const early = await invoiced({ isLate: false });
    const [invoice] = early.state.invoices;
    // Today is still in time
    if (invoice) invoice.dueOn = new Date(today());
    expect((await early.invoices.given(12)).invoices[0]).toMatchObject({ isOverdue: false, nextReminder: null });
    await expect(early.service.preview(1, { level: 1, left: LEFT }, 1)).rejects.toEqual(conflict("not-overdue"));
    const paid = await invoiced();
    await paid.pay(LEFT);
    expect((await paid.invoices.given(12)).invoices[0]).toMatchObject({ isOverdue: false, nextReminder: null, state: "paid" });
    await expect(paid.service.issue(1, { level: 1, left: "0.00" }, 1)).rejects.toEqual(conflict("not-overdue"));
  });

  it("has ten levels at the most", async () => {
    const { service, invoices } = await invoiced();
    for (let level = 1; level <= 10; level += 1) await service.issue(1, { level, left: LEFT }, 1);
    expect((await invoices.given(12)).invoices[0]).toMatchObject({ isOverdue: true, nextReminder: null });
    await expect(service.issue(1, { level: 11, left: LEFT }, 1)).rejects.toEqual(conflict("not-overdue"));
  });

  it("takes no number for a preview, without the name of the user, nor of an invoice there is not", async () => {
    const { service, state } = await invoiced();
    expect((await service.preview(1, { level: 1, left: LEFT }, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(service.issue(2, { level: 1, left: LEFT }, 1)).rejects.toThrow(DocumentNotFound);
    await expect(service.preview(2, { level: 1, left: LEFT }, 1)).rejects.toThrow(DocumentNotFound);
    const names = state.names;
    names.manager = null;
    await expect(service.issue(1, { level: 1, left: LEFT }, 1)).rejects.toEqual(conflict("missing"));
    expect(state.reminders).toEqual([]);
  });
});
