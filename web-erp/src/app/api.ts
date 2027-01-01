// The server's API for the screen: the calls and shapes of core/ (api.ts and the like), each run as a call of the
// session on screen (session-guard.ts), and the answers of the sign-in, a link made and a search checked.
import type { AuthFormFailure } from "@/components/erp/login-form";
import {
  ApiError, type ApiFailure, createOwnProduct as createOwnProductCall, fetchModelLinks as fetchModelLinksCall,
  fetchOptions as fetchOptionsCall, fetchOwnProducts as fetchOwnProductsCall, fetchSignedInUser, type GradeBody,
  linkModel as linkModelCall, type LinkType, type NewOwnProduct, removeGrade as removeGradeCall, type Role,
  search as searchCall, type SearchBody, type SearchResponse, setGrade as setGradeCall, type SignedInUser, signIn as signInCall,
  unlinkModel as unlinkModelCall,
} from "@/core/api";
import type { SearchSettings } from "@/core/search-settings";
import {
  fetchSearchSettings as fetchSearchSettingsCall, saveSearchSettings as saveSearchSettingsCall,
} from "@/core/search-settings-api";
import {
  type CatalogBody, decideMatch as decideMatchCall, fetchCatalogModel as fetchCatalogModelCall, fetchCatalogPage as fetchCatalogPageCall,
  fetchModelMatches as fetchModelMatchesCall,
} from "@/core/catalog-api";
import {
  fetchSupplierCard as fetchSupplierCardCall, fetchSuppliers as fetchSuppliersCall,
  saveSupplierSettings as saveSupplierSettingsCall, type SettingsInput,
} from "@/core/suppliers-api";
import { fetchAiCosts as fetchAiCostsCall } from "@/core/costs-api";
import {
  changeClient as changeClientCall, type ClientChange, type ClientsQuery, createClient as createClientCall,
  fetchClientsPage as fetchClientsPageCall,
} from "@/core/clients-api";
import {
  addOrderItem as addOrderItemCall, addOrderQuantity as addOrderQuantityCall, changeOrder as changeOrderCall, changeOrderItem as changeOrderItemCall,
  changeOrderQuantity as changeOrderQuantityCall, createOrder as createOrderCall, fetchOrder as fetchOrderCall,
  fetchOrdersPage as fetchOrdersPageCall, type NewOrderItem, type OrderChange, type OrdersQuery, type QuantityChange,
  removeOrderItem as removeOrderItemCall, removeOrderQuantity as removeOrderQuantityCall, takeOrderListPrice as takeOrderListPriceCall,
} from "@/core/orders-api";
import {
  addOfferPhoto as addOfferPhotoCall, changeOfferText as changeOfferTextCall, chooseOfferPhotos as chooseOfferPhotosCall,
  fetchOfferDraft as fetchOfferDraftCall, fetchOffers as fetchOffersCall, giveOffer as giveOfferCall, type OfferTerms, type OfferText,
  type PhotoChoice, previewOffer as previewOfferCall,
} from "@/core/offers-api";
import {
  approveOffer as approveOfferCall, type ConfirmationTerms, fetchConfirmationDraft as fetchConfirmationDraftCall,
  fetchConfirmations as fetchConfirmationsCall, fetchOfferChoices as fetchOfferChoicesCall, giveConfirmation as giveConfirmationCall,
  previewConfirmation as previewConfirmationCall, withdrawApproval as withdrawApprovalCall,
} from "@/core/confirmations-api";
import {
  type DeliveryNoteTerms, fetchDeliveryNoteDraft as fetchDeliveryNoteDraftCall, fetchDeliveryNotes as fetchDeliveryNotesCall,
  giveDeliveryNote as giveDeliveryNoteCall, previewDeliveryNote as previewDeliveryNoteCall,
} from "@/core/delivery-notes-api";
import {
  addPayment as addPaymentCall, changePayment as changePaymentCall, fetchInvoiceDraft as fetchInvoiceDraftCall, fetchInvoices as fetchInvoicesCall,
  fetchPrepaymentDraft as fetchPrepaymentDraftCall, giveInvoice as giveInvoiceCall, givePrepayment as givePrepaymentCall, giveReminder as giveReminderCall, type InvoiceTerms, type Payment, type PaymentFields,
  type PrepaymentTerms, previewInvoice as previewInvoiceCall, previewPrepayment as previewPrepaymentCall, previewReminder as previewReminderCall,
  type ReminderSeen, removePayment as removePaymentCall,
} from "@/core/invoices-api";
import {
  type DocumentSettingsChange, fetchDocumentSettings as fetchDocumentSettingsCall, saveDocumentSettings as saveDocumentSettingsCall,
} from "@/core/document-settings-api";
import {
  fetchProfile as fetchProfileCall, removeProfilePhoto as removeProfilePhotoCall, saveProfileName as saveProfileNameCall,
  saveProfilePhoto as saveProfilePhotoCall,
} from "@/core/profile-api";
import {
  type CompetitorCard, type CompetitorInput, fetchCompetitorSettings, saveCompetitorSettings as saveCompetitorSettingsCall,
} from "@/core/competitor-settings-api";
import { fetchOnlineDiscounts, saveOnlineDiscount as saveOnlineDiscountCall } from "@/core/online-discounts-api";
import {
  fetchProductPrices as fetchProductPricesCall, orderPrices as orderPricesCall, type PriceRequest, type ProductPrices,
} from "@/core/prices-api";
import {
  changeOwnProduct as changeOwnProductCall, fetchOwnProductCard as fetchOwnProductCardCall,
  fetchOwnProductsPage as fetchOwnProductsPageCall, type OwnProductChange, type OwnProductsQuery,
} from "@/core/assortment-api";
import {
  type AddHow, addToComparison as addToComparisonCall, changeComparison as changeComparisonCall, changeComparisonItem as changeComparisonItemCall,
  changeComparisonOffer as changeComparisonOfferCall, type ComparisonChange,
  createComparison as createComparisonCall, fetchComparison as fetchComparisonCall, fetchComparisons as fetchComparisonsCall,
  fetchCollection as fetchCollectionCall, removeFromComparison as removeFromComparisonCall, startCollection as startCollectionCall,
  stopCollection as stopCollectionCall,
} from "@/core/comparisons-api";
import {
  type CreatedLink, createInvite as createInviteCall, createReset as createResetCall, fetchUsers as fetchUsersCall,
  type LinkKind, setUserActive as setUserActiveCall,
} from "@/core/users-api";
import { isSearchResponse, searchAnswerProblem } from "./search-answer";
import { guarded } from "./session-guard";

const ROLES: readonly Role[] = ["admin", "manager"];

// The answer of /api/auth/login and /api/auth/me names who is signed in: a server of another version, or a proxy's page,
// must not put an empty login or an unknown role on screen
export function isSignedInUser(value: unknown): value is SignedInUser {
  if (typeof value !== "object" || value === null) return false;
  const { login, role } = value as Record<string, unknown>;
  return typeof login === "string" && login.trim() !== "" && ROLES.includes(role as Role);
}

async function checkedUser(answer: Promise<unknown>): Promise<SignedInUser> {
  const user = await answer;
  if (!isSignedInUser(user)) throw new ApiError({ kind: "bad-answer" });
  return user;
}

export function fetchMe(signal: AbortSignal): Promise<SignedInUser> {
  return checkedUser(fetchSignedInUser(signal));
}

export function signIn(login: string, password: string): Promise<SignedInUser> {
  return checkedUser(signInCall(login, password));
}

const LINK_KINDS: readonly LinkKind[] = ["invite", "reset"];

// The one-time link just made is shown once and cannot be read again: an answer of another shape must fail loudly, not
// put a broken link or a date the screen cannot read on the page
export function isCreatedLink(value: unknown): value is CreatedLink {
  if (typeof value !== "object" || value === null) return false;
  const { kind, token, expiresAt } = value as Record<string, unknown>;
  return LINK_KINDS.includes(kind as LinkKind) && typeof token === "string" && token !== ""
    && typeof expiresAt === "string" && !Number.isNaN(Date.parse(expiresAt));
}

async function checkedLink(answer: Promise<unknown>): Promise<CreatedLink> {
  const link = await answer;
  if (!isCreatedLink(link)) throw new ApiError({ kind: "bad-answer" });
  return link;
}

// A search is paid by the time its answer comes: one the screen cannot read names its field for whoever reads the
// console, without the query or the results
async function checkedSearch(answer: Promise<unknown>): Promise<SearchResponse> {
  const response = await answer;
  if (isSearchResponse(response)) return response;
  console.error(`search: the answer's field «${searchAnswerProblem(response) ?? ""}» is not what the screen reads`);
  throw new ApiError({ kind: "bad-answer" });
}

export function isNetworkFailure(error: unknown): boolean {
  return error instanceof ApiError && error.failure.kind === "network";
}

// A refusal of the sign-in in the kit's words (erp/login-form). A wrong login and a wrong password read the same, as
// the server's 400 and 401 do: the screen does not tell which logins exist.
export function signInFailure(failure: ApiFailure, busyText: string, timeoutText: string): AuthFormFailure {
  switch (failure.kind) {
    case "limited":
      return { kind: "rateLimited", retryAfterSeconds: failure.retryAfterSeconds };
    case "network":
      return { kind: "offline" };
    case "timeout":
      return { kind: "message", message: timeoutText };
    case "bad-answer":
      return { kind: "server" };
    case "status":
      if (failure.status === 400 || failure.status === 401) return { kind: "credentials" };
      // 429 without Retry-After is no limit of attempts the kit could count down
      if (failure.status === 429) return { kind: "rateLimited" };
      // Too many sign-ins at once (src/auth/routes.ts): a second later it goes
      if (failure.status === 503) return { kind: "message", message: busyText };
      return { kind: "server" };
  }
}

export interface LinkFailureTexts {
  refused: string;
  otherPage: string;
  loginTaken: string;
  timeout: string;
}

// A refusal of a link's page (src/auth/admin-routes.ts) in the kit's words: 410 is a link used, past its end or not
// there; 400 the server's own check of the login or the password
export function linkFailure(failure: ApiFailure, texts: LinkFailureTexts): AuthFormFailure {
  switch (failure.kind) {
    case "limited":
      return { kind: "rateLimited", retryAfterSeconds: failure.retryAfterSeconds };
    case "network":
      return { kind: "offline" };
    case "timeout":
      return { kind: "message", message: texts.timeout };
    case "bad-answer":
      return { kind: "server" };
    case "status":
      switch (failure.status) {
        case 400:
          return { kind: "message", message: texts.refused };
        case 403:
          return { kind: "message", message: texts.otherPage };
        case 409:
          return { kind: "message", message: texts.loginTaken };
        case 410:
          return { kind: "linkInvalid" };
        case 429:
          return { kind: "rateLimited" };
        default:
          return { kind: "server" };
      }
  }
}

export const fetchUsers = (signal: AbortSignal) => guarded(() => fetchUsersCall(signal));
export const createInvite = (role: Role) => guarded(() => checkedLink(createInviteCall(role)));
export const createReset = (userId: number) => guarded(() => checkedLink(createResetCall(userId)));
export const setUserActive = (userId: number, isActive: boolean) => guarded(() => setUserActiveCall(userId, isActive));
export const fetchSuppliers = (signal: AbortSignal) => guarded(() => fetchSuppliersCall(signal));
export const fetchAiCosts = (month: string, signal: AbortSignal) => guarded(() => fetchAiCostsCall(month, signal));
export const fetchSupplierCard = (code: string, signal: AbortSignal) => guarded(() => fetchSupplierCardCall(code, signal));
export const saveSupplierSettings = (code: string, change: Partial<SettingsInput>) =>
  guarded(() => saveSupplierSettingsCall(code, change));
// The competitors' cards on «Постачальники»: how each is read, and the online discount of those that give one
export const fetchCompetitors = (signal: AbortSignal) => guarded(async () => {
  const [settings, discounts] = await Promise.all([fetchCompetitorSettings(signal), fetchOnlineDiscounts(signal)]);
  return { ...settings, discounts: discounts.competitors };
});
export const saveCompetitorSettings = (code: string, input: CompetitorInput, seen: CompetitorCard) =>
  guarded(() => saveCompetitorSettingsCall(code, input, seen));
export const saveOnlineDiscount = (code: string, percent: number) => guarded(() => saveOnlineDiscountCall(code, percent));
export const fetchCatalogPage = (body: CatalogBody, signal: AbortSignal) => guarded(() => fetchCatalogPageCall(body, signal));
export const fetchCatalogModel = (modelId: number, signal: AbortSignal) =>
  guarded(() => fetchCatalogModelCall(modelId, signal));
export const fetchModelMatches = (modelId: number, signal: AbortSignal) =>
  guarded(() => fetchModelMatchesCall(modelId, signal));
export const decideMatch = (modelId: number, matchedModelId: number, isSame: boolean) =>
  guarded(() => decideMatchCall(modelId, matchedModelId, isSame));
export const fetchProductPrices = (modelId: number, signal: AbortSignal, shown?: ProductPrices | null) =>
  guarded(() => fetchProductPricesCall(modelId, signal, shown));
// Each new collection visits the competitor's site: the screen sends it once and never retries it
export const orderPrices = (modelId: number, request: PriceRequest) => guarded(() => orderPricesCall(modelId, request));
export const fetchSearchSettings = (signal: AbortSignal) => guarded(() => fetchSearchSettingsCall(signal));
export const saveSearchSettings = (settings: SearchSettings) => guarded(() => saveSearchSettingsCall(settings));
export const fetchOwnProducts = (signal: AbortSignal) => guarded(() => fetchOwnProductsCall(signal));
export const createOwnProduct = (input: NewOwnProduct) => guarded(() => createOwnProductCall(input));
export const unlinkModel = (ownProductId: number, modelId: number) =>
  guarded(() => unlinkModelCall(ownProductId, modelId));
export const linkModel = (ownProductId: number, modelId: number, type: LinkType) =>
  guarded(() => linkModelCall(ownProductId, modelId, type));
export const fetchModelLinks = (modelIds: number[], signal: AbortSignal) =>
  guarded(() => fetchModelLinksCall(modelIds, signal));
export const fetchOwnProductsPage = (query: OwnProductsQuery, signal: AbortSignal) =>
  guarded(() => fetchOwnProductsPageCall(query, signal));
export const fetchOwnProductCard = (id: number, signal: AbortSignal) => guarded(() => fetchOwnProductCardCall(id, signal));
export const changeOwnProduct = (id: number, change: OwnProductChange) => guarded(() => changeOwnProductCall(id, change));
export const fetchComparisons = (signal: AbortSignal) => guarded(() => fetchComparisonsCall(false, signal));
export const fetchAllComparisons = (signal: AbortSignal) => guarded(() => fetchComparisonsCall(true, signal));
export const createComparison = (name: string) => guarded(() => createComparisonCall(name));
export const fetchComparison = (id: number, signal: AbortSignal) => guarded(() => fetchComparisonCall(id, signal));
export const changeComparison = (id: number, change: ComparisonChange) => guarded(() => changeComparisonCall(id, change));
export const addToComparison = (id: number, modelId: number, how: AddHow) => guarded(() => addToComparisonCall(id, modelId, how));
export const changeComparisonItem = (id: number, modelId: number, isPaired: boolean) =>
  guarded(() => changeComparisonItemCall(id, modelId, isPaired));
export const changeComparisonOffer = (id: number, modelId: number, offerModelId: number, isShown: boolean) =>
  guarded(() => changeComparisonOfferCall(id, modelId, offerModelId, isShown));
export const removeFromComparison = (id: number, modelId: number) => guarded(() => removeFromComparisonCall(id, modelId));
export const fetchCollection = (id: number, signal: AbortSignal) => guarded(() => fetchCollectionCall(id, signal));
// Each page of it visits its site and cannot be called back: never retried by the screen
export const startCollection = (id: number) => guarded(() => startCollectionCall(id));
export const stopCollection = (id: number) => guarded(() => stopCollectionCall(id));
export const fetchClientsPage = (query: ClientsQuery, signal: AbortSignal) => guarded(() => fetchClientsPageCall(query, signal));
export const createClient = (fields: ClientChange) => guarded(() => createClientCall(fields));
export const changeClient = (id: number, change: ClientChange) => guarded(() => changeClientCall(id, change));
export const fetchOrdersPage = (query: OrdersQuery, signal: AbortSignal) => guarded(() => fetchOrdersPageCall(query, signal));
export const fetchOrder = (id: number, signal: AbortSignal) => guarded(() => fetchOrderCall(id, signal));
export const createOrder = (clientId: number) => guarded(() => createOrderCall(clientId));
export const changeOrder = (id: number, change: OrderChange) => guarded(() => changeOrderCall(id, change));
export const addOrderItem = (id: number, item: NewOrderItem) => guarded(() => addOrderItemCall(id, item));
export const changeOrderItem = (id: number, itemId: number, discountPercent: string) =>
  guarded(() => changeOrderItemCall(id, itemId, discountPercent));
export const removeOrderItem = (id: number, itemId: number) => guarded(() => removeOrderItemCall(id, itemId));
export const addOrderQuantity = (id: number, itemId: number, quantity: number) => guarded(() => addOrderQuantityCall(id, itemId, quantity));
export const changeOrderQuantity = (id: number, itemId: number, quantityId: number, change: QuantityChange) =>
  guarded(() => changeOrderQuantityCall(id, itemId, quantityId, change));
export const takeOrderListPrice = (id: number, itemId: number, quantityId: number) =>
  guarded(() => takeOrderListPriceCall(id, itemId, quantityId));
export const removeOrderQuantity = (id: number, itemId: number, quantityId: number) =>
  guarded(() => removeOrderQuantityCall(id, itemId, quantityId));
export const fetchOfferDraft = (orderId: number, signal: AbortSignal) => guarded(() => fetchOfferDraftCall(orderId, signal));
export const changeOfferText = (orderId: number, itemId: number, key: OfferText, text: string | null) =>
  guarded(() => changeOfferTextCall(orderId, itemId, key, text));
export const chooseOfferPhotos = (orderId: number, itemId: number, photos: PhotoChoice[]) =>
  guarded(() => chooseOfferPhotosCall(orderId, itemId, photos));
export const addOfferPhoto = (orderId: number, itemId: number, image: string) => guarded(() => addOfferPhotoCall(orderId, itemId, image));
export const previewOffer = (orderId: number, terms: OfferTerms) => guarded(() => previewOfferCall(orderId, terms));
export const giveOffer = (orderId: number, terms: OfferTerms) => guarded(() => giveOfferCall(orderId, terms));
export const fetchOffers = (orderId: number, signal: AbortSignal) => guarded(() => fetchOffersCall(orderId, signal));
export const fetchOfferChoices = (offerId: number, signal: AbortSignal) => guarded(() => fetchOfferChoicesCall(offerId, signal));
export const approveOffer = (orderId: number, offerId: number, quantities: number[]) => guarded(() => approveOfferCall(orderId, offerId, quantities));
export const withdrawApproval = (orderId: number) => guarded(() => withdrawApprovalCall(orderId));
export const fetchConfirmations = (orderId: number, signal: AbortSignal) => guarded(() => fetchConfirmationsCall(orderId, signal));
export const fetchConfirmationDraft = (orderId: number, signal: AbortSignal) => guarded(() => fetchConfirmationDraftCall(orderId, signal));
export const previewConfirmation = (orderId: number, terms: ConfirmationTerms) => guarded(() => previewConfirmationCall(orderId, terms));
export const giveConfirmation = (orderId: number, terms: ConfirmationTerms) => guarded(() => giveConfirmationCall(orderId, terms));
export const fetchDeliveryNotes = (orderId: number, signal: AbortSignal) => guarded(() => fetchDeliveryNotesCall(orderId, signal));
export const fetchDeliveryNoteDraft = (orderId: number, signal: AbortSignal) => guarded(() => fetchDeliveryNoteDraftCall(orderId, signal));
export const previewDeliveryNote = (orderId: number, terms: DeliveryNoteTerms) => guarded(() => previewDeliveryNoteCall(orderId, terms));
export const giveDeliveryNote = (orderId: number, terms: DeliveryNoteTerms) => guarded(() => giveDeliveryNoteCall(orderId, terms));
export const fetchInvoices = (orderId: number, signal: AbortSignal) => guarded(() => fetchInvoicesCall(orderId, signal));
export const fetchInvoiceDraft = (orderId: number, signal: AbortSignal) => guarded(() => fetchInvoiceDraftCall(orderId, signal));
export const previewInvoice = (orderId: number, terms: InvoiceTerms) => guarded(() => previewInvoiceCall(orderId, terms));
export const giveInvoice = (orderId: number, terms: InvoiceTerms) => guarded(() => giveInvoiceCall(orderId, terms));
export const fetchPrepaymentDraft = (orderId: number, signal: AbortSignal) => guarded(() => fetchPrepaymentDraftCall(orderId, signal));
export const previewPrepayment = (orderId: number, terms: PrepaymentTerms) => guarded(() => previewPrepaymentCall(orderId, terms));
export const givePrepayment = (orderId: number, terms: PrepaymentTerms) => guarded(() => givePrepaymentCall(orderId, terms));
export const addPayment = (invoiceId: number, payment: PaymentFields, paid: string) => guarded(() => addPaymentCall(invoiceId, payment, paid));
export const changePayment = (invoiceId: number, seen: Payment, payment: PaymentFields) => guarded(() => changePaymentCall(invoiceId, seen, payment));
export const removePayment = (invoiceId: number, seen: Payment) => guarded(() => removePaymentCall(invoiceId, seen));
export const previewReminder = (invoiceId: number, seen: ReminderSeen) => guarded(() => previewReminderCall(invoiceId, seen));
export const giveReminder = (invoiceId: number, seen: ReminderSeen) => guarded(() => giveReminderCall(invoiceId, seen));
export const fetchProfile = (signal: AbortSignal) => guarded(() => fetchProfileCall(signal));
export const saveProfileName = (name: string) => guarded(() => saveProfileNameCall(name));
export const saveProfilePhoto = (image: string) => guarded(() => saveProfilePhotoCall(image));
export const removeProfilePhoto = () => guarded(() => removeProfilePhotoCall());
export const fetchDocumentSettings = (signal: AbortSignal) => guarded(() => fetchDocumentSettingsCall(signal));
export const saveDocumentSettings = (change: DocumentSettingsChange) => guarded(() => saveDocumentSettingsCall(change));
export const fetchSearchOptions = (signal: AbortSignal) => guarded(() => fetchOptionsCall(signal));
// Each search is paid: the screen sends it once and never retries it
export const search = (body: SearchBody) => guarded(() => checkedSearch(searchCall(body)));
export const setGrade = (searchId: string, modelId: number, body: GradeBody) =>
  guarded(() => setGradeCall(searchId, modelId, body));
export const removeGrade = (searchId: string, modelId: number) => guarded(() => removeGradeCall(searchId, modelId));
