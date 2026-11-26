import type { ukRealtime } from "@/lib/i18n-uk-realtime"

export const enRealtime: typeof ukRealtime = {
  editLock: {
    notice:
      "{{name}} is editing this record. You can view it until they finish.",
    reason: "{{name}} is editing this record",
    lost: "{{name}} is now editing this record. Your changes are safe: you will see a comparison when you save.",
  },
}
