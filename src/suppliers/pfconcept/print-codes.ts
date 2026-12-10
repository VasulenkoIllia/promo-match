// PF Concept's print codes on the shared list (docs/integrations.md, «Техніка друку»). The price feed lists a variant's
// codes (decoCharge, "PAD04,GPE03,LAS03"), the print price feed names each of them (impMethod, 132 codes on 2026-12-10,
// in German or English): the letters are the family, the digits a size or colour class of it. Rundum-Siebdruck (GPE24),
// round drinkware (DRD) and round laser (LASR) go round the body. Litho and web offset on paper (LIT, MPP, WEB), the
// digital sticker (DST), in-mould decoration (IMD), the personal card (PC) and digital hot stamping (DHTS) have no
// family on the list, so they stay unconfirmed, as any code that comes later. Pure.
import { printFacts, type PrintFact, type PrintRule } from "../printing.js";

const RULES: readonly PrintRule[] = [
  [/^LASR\d/, ["laser", "wrap"]],
  [/^LAS\d/, ["laser"]],
  [/^GPE24/, ["screen", "wrap"]],
  [/^(?:GPE|MRA?)\d/, ["screen"]],
  [/^PADA?\d/, ["pad"]],
  // Sieb-Transferdruck, DTF and Digital-Transferdruck
  [/^(?:TRAT?|DTF|DTR(?:T?S)?)\d/, ["transfer"]],
  [/^DRD\d/, ["digital", "wrap"]],
  // Digitaldruck, on paper, and the raised gloss print
  [/^(?:DPRINT|DPP|D3D)\d/, ["digital"]],
  [/^EMB(?:3D|F)?\d/, ["embroidery"]],
  [/^SUBM?\d/, ["sublimation"]],
  [/^DOM\d/, ["doming"]],
  // Prägung and Farbprägung (hot foil stamping)
  [/^(?:DEB|HTS)\d/, ["embossing"]],
];

export function pfconceptPrintTechniques(codes: string[]): PrintFact[] {
  return printFacts(codes, RULES);
}
