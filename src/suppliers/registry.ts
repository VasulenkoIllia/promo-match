// The suppliers the import knows, each built from its .env keys when it is asked for. A new supplier is a module of
// its own (src/suppliers/<code>/) and a line here. Which of them a nightly run reads is their settings on the card
// (src/suppliers/settings.ts, nightlyPlan).
import { scraperAccess } from "../competitors/adapter.js";
import { competitorPhotoFetch } from "../competitors/photos.js";
import { type CompetitorSettingsMap, settingsOf } from "../competitors/settings.js";
import { isCompetitorCode } from "../competitors/supplier-codes.js";
import { required } from "../config.js";
import { andaAdapter } from "./anda/adapter.js";
import { andaSource } from "./anda/api.js";
import { axpolAdapter } from "./axpol/adapter.js";
import { bluecollectionAdapter } from "./bluecollection/adapter.js";
import { AXPOL_DISCOUNT_PERCENT, BLUECOLLECTION_DISCOUNT_PERCENT } from "./discounts.js";
import { inspirionAdapter } from "./inspirion/adapter.js";
import { easygiftsAdapter, type FeedUrls, macmaAdapter } from "./macma/adapter.js";
import { FEED_URL_VARIABLES, feedUrl, STOCK_URL_VARIABLES } from "./macma/api.js";
import { ArchiveReader, archivePhotoFetch } from "./macma/archive.js";
import { imageServerLoginFromEnv, imageServerPhotoFetch } from "./macma/images.js";
import type { UrlFetch } from "./http.js";
import { makitoAdapter } from "./makito/adapter.js";
import { type Credentials, MakitoSession, makitoPhotoFetch } from "./makito/api.js";
import { midoceanAdapter } from "./midocean/adapter.js";
import { pfconceptAdapter } from "./pfconcept/adapter.js";
import { TOKEN_FEED_VARIABLES, type TokenFeedUrls, tokenFeedUrl } from "./pfconcept/api.js";
import type { SourceSchedule } from "./settings.js";
import { strickerAdapter } from "./stricker/adapter.js";
import { ACCESS_KEY_VARIABLE, strickerAccessKey } from "./stricker/api.js";
import type { SupplierAdapter } from "./types.js";

export const SUPPLIER_CODES = [
  "axpol", "midocean", "inspirion", "bluecollection", "makito", "macma", "easygifts", "anda", "pfconcept", "stricker",
] as const;
export type SupplierCode = (typeof SUPPLIER_CODES)[number];

export function isSupplierCode(value: string): value is SupplierCode {
  return (SUPPLIER_CODES as readonly string[]).includes(value);
}

// schedule: the source's settings row, whose discount the adapter takes; the code's percent without one
export function adapterFor(code: SupplierCode, schedule?: SourceSchedule): SupplierAdapter {
  switch (code) {
    case "axpol":
      return axpolAdapter({
        login: required("AXPOL_LOGIN"), password: required("AXPOL_PASSWORD"), apiKey: required("AXPOL_API_KEY"),
      }, schedule?.discountPercent ?? AXPOL_DISCOUNT_PERCENT);
    case "midocean":
      return midoceanAdapter(required("MIDOCEAN_API_KEY"));
    case "inspirion":
      return inspirionAdapter(required("INSPIRION_API_KEY"));
    case "bluecollection":
      return bluecollectionAdapter({
        username: required("BLUECOLLECTION_USERNAME"), password: required("BLUECOLLECTION_PASSWORD"),
      }, schedule?.discountPercent ?? BLUECOLLECTION_DISCOUNT_PERCENT);
    case "makito":
      return makitoAdapter(makitoCredentials());
    case "macma":
      return macmaAdapter(macmaUrls(code));
    case "easygifts":
      return easygiftsAdapter(macmaUrls(code), imageServerLoginFromEnv() !== undefined);
    // Read daily with the others (owner's decision 2026-11-09); ANDA_FEED_DIR reads saved files away from the server
    case "anda":
      return andaAdapter(andaSource(
        process.env.ANDA_FEED_DIR || undefined, () => required("ANDA_FEED_TOKEN"), process.env.NODE_ENV === "production",
      ));
    case "pfconcept":
      return pfconceptAdapter(pfconceptUrls());
    case "stricker":
      return strickerAdapter(strickerAccessKey(required(ACCESS_KEY_VARIABLE)));
  }
}

// The three feeds with the client's token in their address; the product feeds are public and fixed in the adapter
function pfconceptUrls(): TokenFeedUrls {
  return {
    prices: tokenFeedUrl("prices", required(TOKEN_FEED_VARIABLES.prices)),
    printPrices: tokenFeedUrl("printPrices", required(TOKEN_FEED_VARIABLES.printPrices)),
    stock: tokenFeedUrl("stock", required(TOKEN_FEED_VARIABLES.stock)),
  };
}

// The catalogue and stock feeds of Macma or Easy Gifts: both are required, the stock is read every night with the
// catalogue (owner's choice 2026-12-07)
function macmaUrls(code: "macma" | "easygifts"): FeedUrls {
  return {
    catalog: feedUrl(FEED_URL_VARIABLES[code], required(FEED_URL_VARIABLES[code])),
    stock: feedUrl(STOCK_URL_VARIABLES[code], required(STOCK_URL_VARIABLES[code])),
  };
}

export function makitoCredentials(): Credentials {
  return { clientId: required("MAKITO_CLIENT_ID"), clientSecret: required("MAKITO_CLIENT_SECRET") };
}

// How the embeddings fetch a source's photos: Makito's answer 401 without its token, those of Macma and Easy Gifts are
// entries of a ZIP archive (Easy Gifts' others on its image server, with the login), a competitor's come through the
// collection service (its source there and its photo hosts are its settings), the others are public. Built for that source
// only, so a run of another one needs no Makito keys.
export function photoFetchFor(code: string, secrets: string[], competitors: CompetitorSettingsMap): UrlFetch | undefined {
  if (code === "macma") return archivePhotoFetch(new ArchiveReader());
  if (code === "easygifts") {
    const archive = archivePhotoFetch(new ArchiveReader());
    const login = imageServerLoginFromEnv();
    if (!login) return archive;
    // Scrubbed from every message of the run from then on
    secrets.push(...login.secrets);
    return imageServerPhotoFetch(login, archive);
  }
  if (isCompetitorCode(code)) {
    const settings = settingsOf(code, competitors);
    return competitorPhotoFetch(code, settings.photoHosts, scraperAccess(code, settings), secrets);
  }
  return code === "makito" ? makitoPhotoFetch(new MakitoSession(makitoCredentials(), secrets)) : undefined;
}
