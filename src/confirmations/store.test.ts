import { describe, expect, it } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { OrderNotFound } from "../orders/errors.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import type { ConfirmationContent } from "./content.js";
import { type ConfirmationConflict, ConfirmationInputError, ConfirmationNotFound } from "./errors.js";
import type { DeliveryTerms } from "./request.js";
import { createConfirmationsService } from "./store.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const TERMS: DeliveryTerms = { deliveryTime: "10 Arbeitstage", deliveryAddress: "Lager 5\n54321 Hafen", comment: null };
// Of order 12: 1 offers a product for 100 pieces or 250, 2 for 250 alone at another price, 4 is made out to another client, 5 to the same one with its address put right
const OFFERS = [
  { id: 1, orderId: 12, number: "AN-1000", content: contentOf(orderRow([quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))])) },
  { id: 2, orderId: 12, number: "AN-1001", content: contentOf(orderRow([quantity(6, 250, net("1.7"))])) },
  { id: 3, orderId: 13, number: "AN-1002", content: contentOf(orderRow([quantity(5, 100)])) },
  { id: 4, orderId: 12, number: "AN-1003", content: contentOf(orderRow([quantity(5, 100)], { ...CLIENT, id: 8, companyName: "Beispiel AG" })) },
  { id: 5, orderId: 12, number: "AN-1004", content: contentOf(orderRow([quantity(5, 100)], { ...CLIENT, street: "Weg 20", country: null })) },
];

interface Approval {
  offerId: number;
  quantities: number[];
  updatedAt: Date;
}

interface Given {
  id: number;
  offerId: number;
  number: string;
  content: ConfirmationContent;
  pdf: Uint8Array;
}

interface Options {
  sellerName?: string | null;
  managerName?: string | null;
}

function fake({ sellerName = SELLER.name, managerName = "Erika Beispiel" }: Options = {}) {
  const state = { nextNumber: 1000, approval: null as Approval | null, given: [] as Given[], now: Date.parse("2027-01-02T10:00:00Z") };
  // Each write of the approval has a later time of its own, as the database has
  const touched = () => new Date(state.now += 1);
  const db = {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(db),
    $queryRaw: (strings: TemplateStringsArray, orderId: number) => {
      if (strings.join("").includes("FOR UPDATE")) return Promise.resolve(orderId === 12 ? [{ id: 12 }] : []);
      return Promise.resolve(state.given.map(({ id, offerId, number, content }) => ({
        id, offerId, number, issuedOn: "2027-01-02", offerNumber: content.offerNumber, gross: content.sum.gross,
        quantities: content.products.map((product) => product.quantity),
      })).reverse());
    },
    clientOrder: { count: ({ where }: { where: { id: number } }) => Promise.resolve(where.id === 12 ? 1 : 0) },
    documentSettings: { findUniqueOrThrow: () => Promise.resolve({ ...SELLER, name: sellerName }) },
    userProfile: { findUnique: () => Promise.resolve({ name: managerName }) },
    offer: {
      findUnique: ({ where }: { where: { id: number } }) => Promise.resolve(OFFERS.find(({ id }) => id === where.id) ?? null),
      findFirst: ({ where }: { where: { id: number; orderId: number } }) =>
        Promise.resolve(OFFERS.find(({ id, orderId }) => id === where.id && orderId === where.orderId) ?? null),
    },
    offerApproval: {
      findUnique: () => Promise.resolve(state.approval && { ...state.approval, offer: OFFERS.find(({ id }) => id === state.approval?.offerId) }),
      upsert: ({ update }: { update: Omit<Approval, "updatedAt"> }) => {
        state.approval = { ...update, updatedAt: touched() };
        return Promise.resolve({ orderId: 12 });
      },
      update: () => {
        if (state.approval) state.approval = { ...state.approval, updatedAt: touched() };
        return Promise.resolve({ orderId: 12 });
      },
      deleteMany: () => {
        state.approval = null;
        return Promise.resolve({ count: 1 });
      },
    },
    orderConfirmation: {
      count: () => Promise.resolve(state.given.length),
      findFirst: () => Promise.resolve(state.given.at(-1) ?? null),
      create: ({ data }: { data: Omit<Given, "id"> }) => {
        const id = state.given.length + 1;
        state.given.push({ ...data, id });
        return Promise.resolve({ id });
      },
    },
    numbering: {
      update: ({ where }: { where: { kind: string } }) => {
        expect(where.kind).toBe("order_confirmation");
        state.nextNumber += 1;
        return Promise.resolve({ prefix: "AB-", nextNumber: state.nextNumber });
      },
    },
  };
  return { state, service: createConfirmationsService(db as unknown as PrismaClient) };
}

const conflict = (reason: string) => expect.objectContaining({ name: "ConfirmationConflict", reason }) as ConfirmationConflict;

describe("approve", () => {
  it("takes one offer of the order with a quantity of each product, in place of the one before", async () => {
    const { service, state } = fake();
    expect(await service.approve(12, { offerId: 1, quantities: [250] })).toEqual({
      approved: { offerId: 1, offerNumber: "AN-1000", quantities: [250] }, confirmations: [], isOutdated: false,
    });
    expect((await service.approve(12, { offerId: 2, quantities: [250] })).approved).toMatchObject({ offerId: 2, offerNumber: "AN-1001" });
    expect(state.approval).toMatchObject({ offerId: 2 });
  });

  it("refuses a quantity not offered, another order's offer and an order that is not there", async () => {
    const { service, state } = fake();
    await expect(service.approve(12, { offerId: 1, quantities: [300] })).rejects.toThrow(ConfirmationInputError);
    await expect(service.approve(12, { offerId: 1, quantities: [100, 250] })).rejects.toThrow(ConfirmationInputError);
    await expect(service.approve(12, { offerId: 3, quantities: [100] })).rejects.toThrow(ConfirmationNotFound);
    await expect(service.approve(14, { offerId: 1, quantities: [100] })).rejects.toThrow(OrderNotFound);
    expect(state.approval).toBeNull();
  });

  it("is taken back only while the client has no confirmation", async () => {
    const { service, state } = fake();
    await service.approve(12, { offerId: 1, quantities: [100] });
    expect((await service.withdraw(12)).approved).toBeNull();
    await service.approve(12, { offerId: 1, quantities: [100] });
    await service.issue(12, TERMS, (await service.draft(12, 1)).version, 1);
    await expect(service.withdraw(12)).rejects.toEqual(conflict("confirmed"));
    expect(state.approval).not.toBeNull();
  });
});

describe("issue", () => {
  async function approved(options?: Options) {
    const made = fake(options);
    await made.service.approve(12, { offerId: 1, quantities: [250] });
    return { ...made, version: (await made.service.draft(12, 1)).version };
  }

  it("gives the next number to the confirmation it writes, with nothing of our costs in it", async () => {
    const { service, state, version } = await approved();
    expect(await service.issue(12, TERMS, version, 1)).toMatchObject({ id: 1, number: "AB-1000", offerNumber: "AN-1000", gross: "519.44", isReplaced: false });
    const [given] = state.given;
    expect(given).toMatchObject({ orderId: 12, offerId: 1, number: "AB-1000" });
    expect(Buffer.from(given?.pdf ?? []).subarray(0, 5).toString()).toBe("%PDF-");
    expect(given?.content).toMatchObject({ offerNumber: "AN-1000", deliveryTime: "10 Arbeitstage", products: [{ quantity: 250, total: "436.50" }] });
    const content = JSON.stringify(given?.content);
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });

  it("gives no second one to the same request sent again", async () => {
    const { service, state, version } = await approved();
    await service.issue(12, TERMS, version, 1);
    await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("changed"));
    expect([state.given.length, state.nextNumber]).toEqual([1, 1001]);
  });

  it("takes no number for an approval changed since it was seen, nor while something is missing", async () => {
    const changed = await approved();
    await changed.service.approve(12, { offerId: 2, quantities: [250] });
    await expect(changed.service.issue(12, TERMS, changed.version, 1)).rejects.toEqual(conflict("changed"));
    expect(changed.state.nextNumber).toBe(1000);
    for (const options of [{ sellerName: null }, { managerName: null }]) {
      const { service, state, version } = await approved(options);
      await expect(service.issue(12, TERMS, version, 1)).rejects.toEqual(conflict("missing"));
      expect([state.given.length, state.nextNumber]).toEqual([0, 1000]);
    }
  });

  it("needs an offer approved", async () => {
    const { service, state } = fake();
    await expect(service.draft(12, 1)).rejects.toEqual(conflict("not-approved"));
    await expect(service.issue(12, TERMS, "2027-01-02T10:00:00.000Z", 1)).rejects.toEqual(conflict("not-approved"));
    await expect(service.draft(14, 1)).rejects.toThrow(OrderNotFound);
    expect(state.nextNumber).toBe(1000);
  });

  it("leaves the number to the confirmation: a preview takes none and changes nothing", async () => {
    const { service, state, version } = await approved();
    expect((await service.preview(12, TERMS, version, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    expect([state.given.length, state.nextNumber, state.approval?.updatedAt.toISOString()]).toEqual([0, 1000, version]);
  });
});

describe("a confirmation given", () => {
  it("is replaced by the next one, and out of date once something else is approved", async () => {
    const { service } = fake();
    await service.approve(12, { offerId: 1, quantities: [100] });
    await service.issue(12, TERMS, (await service.draft(12, 1)).version, 1);
    expect((await service.confirmations(12)).isOutdated).toBe(false);
    // Another quantity of the same offer as much as another offer
    expect((await service.approve(12, { offerId: 1, quantities: [250] })).isOutdated).toBe(true);
    expect((await service.approve(12, { offerId: 2, quantities: [250] })).isOutdated).toBe(true);
    await service.issue(12, TERMS, (await service.draft(12, 1)).version, 1);
    const { confirmations, isOutdated } = await service.confirmations(12);
    expect(confirmations).toMatchObject([
      { number: "AB-1001", offerNumber: "AN-1001", isReplaced: false }, { number: "AB-1000", offerNumber: "AN-1000", isReplaced: true },
    ]);
    expect(isOutdated).toBe(false);
  });

  it("hands its delivery on to the one that corrects it, the time only for the same offer", async () => {
    const { service } = fake();
    await service.approve(12, { offerId: 1, quantities: [100] });
    const first = await service.draft(12, 1);
    expect(first).toMatchObject({ deliveryTime: "6-8 Arbeitstage", deliveryAddress: null, replaces: null });
    await service.issue(12, TERMS, first.version, 1);
    expect(await service.draft(12, 1)).toMatchObject({ ...TERMS, replaces: "AB-1000" });
    await service.approve(12, { offerId: 2, quantities: [250] });
    expect(await service.draft(12, 1)).toMatchObject({ deliveryTime: "6-8 Arbeitstage", deliveryAddress: TERMS.deliveryAddress });
  });

  it("hands nothing of its client on to another one the order has now", async () => {
    const { service } = fake();
    await service.approve(12, { offerId: 1, quantities: [100] });
    await service.issue(12, { ...TERMS, comment: "Bitte bei Frau Muster melden." }, (await service.draft(12, 1)).version, 1);
    await service.approve(12, { offerId: 4, quantities: [100] });
    expect(await service.draft(12, 1)).toMatchObject({ client: expect.arrayContaining(["Beispiel AG"]) as string[], deliveryAddress: null, comment: null, replaces: "AB-1000" });
    await service.approve(12, { offerId: 5, quantities: [100] });
    expect(await service.draft(12, 1)).toMatchObject({ deliveryAddress: TERMS.deliveryAddress, comment: "Bitte bei Frau Muster melden." });
  });
});

describe("choices", () => {
  it("are the quantities and prices of the offer as its client pays them", async () => {
    const { service } = fake();
    expect(await service.choices(1)).toEqual({ isPerson: false, products: [{
      title: "Tasse", features: expect.stringContaining("Farbe: weiß") as string, printNote: null, discountPercent: "3.00",
      prices: [{ quantity: 100, unitPrice: "2.00", total: "194.00" }, { quantity: 250, unitPrice: "1.80", total: "436.50" }],
    }] });
    await expect(service.choices(9)).rejects.toThrow(ConfirmationNotFound);
  });
});
