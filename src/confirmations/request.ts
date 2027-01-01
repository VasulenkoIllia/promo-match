// The input of the confirmations API (docs/integrations.md, «Підтвердження»): the JSON schemas of
// src/confirmations/routes.ts, then what they cannot check.
import { addressSchema, parseAddress, textSchema, versionSchema } from "../documents/request.js";
import { tidiedText } from "../own-products/request.js";

const MAX_ID = 2_147_483_647;
// As the migration order_confirmations bounds them
const MAX_PRODUCTS = 50;
const MAX_QUANTITY = 1_000_000;
const MAX_DELIVERY_TIME_CHARS = 200;
const MAX_COMMENT_CHARS = 1_000;
const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;

export const approvalBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["offerId", "quantities"],
  properties: {
    offerId: ID,
    quantities: { type: "array", minItems: 1, maxItems: MAX_PRODUCTS, items: { type: "integer", minimum: 1, maximum: MAX_QUANTITY } },
  },
} as const;

export interface ApprovalBody {
  offerId: number;
  // One of those offered for each product of the offer, in its order
  quantities: number[];
}

export const confirmationBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["deliveryTime", "deliveryAddress", "comment", "version"],
  properties: {
    deliveryTime: textSchema(MAX_DELIVERY_TIME_CHARS), deliveryAddress: addressSchema, comment: textSchema(MAX_COMMENT_CHARS), version: versionSchema,
  },
};

// What the user may set before a confirmation is given (owner's decision 2027-01-01); null: not printed
export interface DeliveryTerms {
  // «10 Arbeitstage» as much as a day
  deliveryTime: string | null;
  // A line each; null: the client's own
  deliveryAddress: string | null;
  comment: string | null;
}

export interface ConfirmationBody extends DeliveryTerms {
  version: string;
}

export function parseDelivery({ deliveryTime, deliveryAddress, comment }: DeliveryTerms): DeliveryTerms {
  return {
    deliveryTime: deliveryTime?.replaceAll(/\s+/g, " ").trim() || null, deliveryAddress: parseAddress(deliveryAddress), comment: tidiedText(comment ?? ""),
  };
}
