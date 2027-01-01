// The input of the delivery notes API (docs/integrations.md, «Накладні»).
import { addressSchema, versionSchema } from "../documents/request.js";

export const deliveryNoteBodySchema = {
  type: "object", additionalProperties: false, required: ["deliveryAddress", "version"],
  properties: { deliveryAddress: addressSchema, version: versionSchema },
};

// What the user may set before a delivery note is given
export interface DeliveryNoteTerms {
  // A line each; null: the client's own
  deliveryAddress: string | null;
}

export interface DeliveryNoteBody extends DeliveryNoteTerms {
  version: string;
}
