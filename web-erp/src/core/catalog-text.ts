// The words of the catalogue (pages/CatalogPage.tsx) that are not the page's own texts in i18n/uk.json: the print
// techniques' names and the failures of its calls, as text.ts and suppliers-text.ts have theirs. Pure.
import type { ApiFailure } from "./api";
import { type ErrorText, formatNumber } from "./text";
import { defaultStatusText, statusErrorText } from "./users-text";

// The shared list of src/suppliers/printing.ts; a code beyond it is shown as it is
const PRINT_NAMES: Partial<Record<string, string>> = {
  laser: "лазерне гравірування", embroidery: "вишивка", pad: "тамподрук", screen: "шовкодрук", transfer: "трансфер",
  sublimation: "сублімація", digital: "цифровий друк", embossing: "тиснення", doming: "домінг", wrap: "друк по колу 360°",
  unconfirmed: "код без пояснення",
};

export function printNames(codes: string[]): string {
  return codes.map((code) => PRINT_NAMES[code] ?? code).join(", ");
}

export function catalogErrorText(failure: ApiFailure): ErrorText {
  // The search's words for a limit name searches: a page of the catalogue is not one
  if (failure.kind === "limited") {
    return { message: `Забагато сторінок каталогу за хвилину. Спробуйте за ${formatNumber(failure.retryAfterSeconds)} с.`, detail: null };
  }
  return statusErrorText(failure, (status) => {
    switch (status) {
      case 400:
        return "Сервер не прийняв фільтри. Перевірте поля й спробуйте ще раз.";
      case 429:
        return "Забагато сторінок каталогу за хвилину. Зачекайте трохи й спробуйте ще раз.";
      case 504:
        return "Сторінка каталогу читалась задовго. Звузьте фільтри чи спробуйте ще раз.";
      default:
        return defaultStatusText(status);
    }
  });
}

export function catalogModelErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) =>
    (status === 404 ? "Такої моделі немає в каталозі. Закрийте картку й оновіть перелік." : defaultStatusText(status)));
}
