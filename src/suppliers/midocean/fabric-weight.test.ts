import { describe, expect, it } from "vitest";
import { midoceanFabricWeight } from "./fabric-weight.js";

describe("midoceanFabricWeight", () => {
  it("reads the bare number after a fabric, in any case", () => {
    expect(midoceanFabricWeight(["100% combed Ringspun cotton PIQUÉ 180, Rib 1x1 collar"])).toBe("180 g/m2");
    expect(midoceanFabricWeight(["95% combed cotton - 5% elastane jersey 180 with carbon finish"])).toBe("180 g/m2");
    expect(midoceanFabricWeight(["100% cotton FLEECE 280 LSF (Low Shrinkage Fleece)"])).toBe("280 g/m2");
    expect(midoceanFabricWeight(["waterproof breathable membrane SOFT SHELL 270"])).toBe("270 g/m2");
    expect(midoceanFabricWeight(["Breathability rating: 500 g/m²/24 h Softshell 270, Front opening"])).toBe("270 g/m2");
  });

  it("takes no thread count, share, size, weight of a piece or capacity for it", () => {
    expect(midoceanFabricWeight(["Lining: 100% polyester 210T, outer polyester 300D"])).toBeNull();
    expect(midoceanFabricWeight(["Polar fleece 100% polyester", "cotton 100 cm", "Fabric 120 x 80"])).toBeNull();
    expect(midoceanFabricWeight(["T-shirt 190g", "polyester Knit 245 g/pc", "cotton 1500"])).toBeNull();
  });

  it("leaves a weight with its unit to the shared parser", () => {
    expect(midoceanFabricWeight(["cotton twill 150 gr/m² with"])).toBeNull();
  });

  it("says nothing of two fabrics of different weights, and takes one weight said twice for one", () => {
    expect(midoceanFabricWeight(["Outer: softshell 340, lining: fleece 140"])).toBeNull();
    expect(midoceanFabricWeight(["cotton JERSEY 150", "Jersey 150 T-shirt", null])).toBe("150 g/m2");
  });
});
