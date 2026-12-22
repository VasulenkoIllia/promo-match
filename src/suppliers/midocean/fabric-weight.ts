// The weight of Midocean's textiles, which its texts give after the fabric with no unit: "JERSEY 150", "Piqué 210",
// "SOFTSHELL 340" (251 of 424 models of clothing in the catalogue of 2026-12-21; where the short description says the
// weight too, "T-SHIRT 150", the two agree in all 78). Midocean's alone: another supplier's bare number after a fabric
// was not looked at. Pure.

const FABRICS = String.raw`jersey|piqu[eé]|fleece|twill|soft ?shell|terry|polycotton|cotton|polyester|oxford|poplin|stretch|satin|canvas|interlock|mesh|microfib(?:re|er)|herringbone|waxed|fabric`;
// What makes the number something else: a thread count ("taffeta 210T", "polyester 300D"), a share, a size, a weight with
// a unit of its own, which the shared parser reads (src/suppliers/specs.ts) or leaves as the weight of a piece
const OTHER_NUMBER = String.raw`\d|[.,]\d|\s*(?:[%°×/~]|x\s*\d|[-–]\s*\d|(?:t|d|den|g|gr|gm|gsm|kg|ml|cl|l|mah|mm|cm|m)\b)`;
const FABRIC_WEIGHT = new RegExp(String.raw`(?<!\p{L})(?:${FABRICS})\s+(\d{3})(?!${OTHER_NUMBER})`, "giu");

// As a field of its own with the unit (ModelInput.specFields.gsm); null with none, or with two fabrics of different
// weights, where nothing says which is asked
export function midoceanFabricWeight(texts: (string | null)[]): string | null {
  const weights = new Set(texts.flatMap((text) => [...(text ?? "").matchAll(FABRIC_WEIGHT)].map(([, weight]) => weight)));
  const [weight, ...others] = weights;
  return weight === undefined || others.length ? null : `${weight} g/m2`;
}
