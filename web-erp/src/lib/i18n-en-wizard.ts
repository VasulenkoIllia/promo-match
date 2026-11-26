import type { ErpUiTranslation } from "@/lib/i18n-uk"
import type { ukWizard } from "@/lib/i18n-uk-wizard"

export const enWizard = {
  wizard: {
    stepsLabel: "Steps",
    stepOf: "Step {{current}} of {{total}}",
    stepDone: "done",
    stepInvalid: "has errors",
    optional: "Optional",
    next: "Next",
    back: "Back",
    skip: "Skip",
    edit: "Change",
    editStep: "Change: {{step}}",
    notSet: "Not set",
  },
} satisfies ErpUiTranslation<typeof ukWizard>
