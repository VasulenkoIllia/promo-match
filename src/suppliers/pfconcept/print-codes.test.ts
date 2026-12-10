import { describe, expect, it } from "vitest";
import { pfconceptPrintTechniques } from "./print-codes.js";

describe("pfconceptPrintTechniques", () => {
  it("reads each family of the print price feed", () => {
    const cases: [string, string[]][] = [
      ["LAS03", ["laser"]], ["LASR01", ["laser", "wrap"]], ["GPE03", ["screen"]], ["GPE2401", ["screen", "wrap"]],
      ["GPE24A2", ["screen", "wrap"]], ["MR07", ["screen"]], ["MRA8", ["screen"]], ["PAD04", ["pad"]], ["PADA2", ["pad"]],
      ["TRAT03", ["transfer"]], ["DTF02", ["transfer"]], ["DTRTS01", ["transfer"]], ["DRD03", ["digital", "wrap"]],
      ["DPRINT06", ["digital"]], ["D3D07", ["digital"]], ["EMBF03", ["embroidery"]], ["EMB3D01", ["embroidery"]],
      ["SUBM01", ["sublimation"]], ["DOM001", ["doming"]], ["DEB02", ["embossing"]], ["HTS02", ["embossing"]],
    ];
    for (const [code, facts] of cases) expect(pfconceptPrintTechniques([code]), code).toEqual(facts);
  });

  it("leaves litho, web offset, stickers, in-mould, the personal card and an unknown code unconfirmed", () => {
    for (const code of ["LIT04", "LITFC02", "MPP01", "WEB03", "DST01", "IMD02", "PC02", "DHTS01", "XYZ1"]) {
      expect(pfconceptPrintTechniques([code]), code).toEqual(["unconfirmed"]);
    }
  });

  it("gives a model the techniques of all its codes once", () => {
    expect(pfconceptPrintTechniques(["PAD04", "GPE03", "LAS03", "LASR01"])).toEqual(["laser", "pad", "screen", "wrap"]);
  });
});
