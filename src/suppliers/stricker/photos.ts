// Photos of a Stricker model (docs/integrations.md, «Stricker Webservice»): the products give file names only
// (AllImageList, "11003_set.jpg, 11003_124-a.jpg, 11003_124.jpg"), served by Stricker's CDN in 1000x1000 (50-110 KB,
// 2026-12-21; the high-resolution ones are 1-3 MB). A name "<model>_<colour>[-_<view>]" belongs to the variants of
// that colour, its own picture (OptionalImage1) first; the others (the set, ambience, box, packaging) to every variant
// after its own. A picture of a colour no variant has is left out and counted. Pure.
import type { Checks } from "../checks.js";
import { cleanText } from "../normalize.js";
import type { PhotoInput } from "../types.js";

export const PHOTO_BASE = "https://cdn.hideacontent.com/public/products/1000x1000/";
const PHOTO_FILE = /^[\w .-]+\.(?:jpe?g|png)$/i;
const LIST_SEPARATOR = ",";
// "11003_124-a.jpg", "91945_103_a.jpg": the model's code, the colour, a view. The code's case may differ from the
// product's: 75001s_360.jpg is of 75001S, 92471a_103_a.jpg of 92471A
const COLOUR_FILE = /^([^_]+)_([^._-]+)(?:[-_][^.]*)?\.\w+$/;
// Every colour code of 2026-12-21 is three digits; a longer number is another model's code (the shared picture
// 92521_92681_92682_92359_amb.jpg of four models)
const COLOUR_CODE = /^\d{3}$/;

interface PhotoVariant {
  sku: string;
  colorCode: string | null;
  // OptionalImage1: the variant's own picture
  ownFile: string | null;
}

function filesOf(list: unknown, code: string, checks: Checks): string[] {
  const files: string[] = [];
  for (const name of (cleanText(list) ?? "").split(LIST_SEPARATOR).map((item) => cleanText(item))) {
    if (name === null) continue;
    if (!PHOTO_FILE.test(name)) checks.add("photo file names that do not read", code);
    else if (!files.includes(name)) files.push(name);
  }
  return files;
}

// The colour a file belongs to, or null for a picture of the whole model
function colourOf(file: string, code: string): string | null {
  const [, model, colour] = COLOUR_FILE.exec(file) ?? [];
  return model?.toLowerCase() === code.toLowerCase() && colour !== undefined && COLOUR_CODE.test(colour) ? colour : null;
}

// The model's photos in the order of its list, each linked to the variants that show it, in the order they show it
export function strickerPhotos(code: string, list: unknown, variants: PhotoVariant[], checks: Checks): PhotoInput[] {
  const files = filesOf(list, code, checks);
  const colours = new Set(variants.map((variant) => variant.colorCode).filter((colour) => colour !== null));
  const shown = files.filter((file) => {
    const colour = colourOf(file, code);
    if (colour === null || colours.has(colour)) return true;
    checks.add("photos of a colour no variant has, left out", file);
    return false;
  });
  const photos = new Map(shown.map((file, position): [string, PhotoInput] => [file, {
    url: `${PHOTO_BASE}${encodeURIComponent(file)}`, urlLarge: null, kind: null, position, variantLinks: [],
  }]));
  for (const variant of variants) {
    // Its colour's pictures could not be told from the others': every picture shows on it
    if (variant.colorCode && !COLOUR_CODE.test(variant.colorCode)) checks.add("colour codes other than three digits", variant.sku);
    const own = variant.ownFile && photos.has(variant.ownFile) ? [variant.ownFile] : [];
    if (variant.ownFile && !own.length) checks.add("variant photos not in the model's list", variant.sku);
    const ofColour = shown.filter((file) => colourOf(file, code) === variant.colorCode);
    const ofModel = shown.filter((file) => colourOf(file, code) === null);
    // The own picture is one of its colour's too: once, first
    const order = [...new Set([...own, ...ofColour, ...ofModel])];
    if (!order.length) checks.add("variants without photos", variant.sku);
    order.forEach((file, position) => photos.get(file)?.variantLinks.push({ sku: variant.sku, position }));
  }
  return [...photos.values()];
}
