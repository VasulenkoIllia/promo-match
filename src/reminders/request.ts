// The input of the reminders API (docs/integrations.md, «Нагадування про оплату»): the JSON schema of src/reminders/routes.ts.
import { AMOUNT_PATTERN } from "../invoices/request.js";

const MAX_SMALLINT = 32_767;

export const reminderBodySchema = {
  type: "object", additionalProperties: false, required: ["level", "left"],
  properties: { level: { type: "integer", minimum: 1, maximum: MAX_SMALLINT }, left: { type: "string", pattern: AMOUNT_PATTERN } },
};

// What the user has seen: the level of the reminder asked for, and what is left of the invoice
export interface ReminderBody {
  level: number;
  left: string;
}
