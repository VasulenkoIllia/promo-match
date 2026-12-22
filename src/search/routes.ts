// The search API of stage 4 (docs/integrations.md, «Пошук»).
//   POST /api/search          { text?, image?, model?, limit?, parseQuery?, conditionPass?, settings?, filters?: {
//                               sources?, categories?, sharedCategories?, minStock? }, exactConditions? }; the answer
//                               carries the settings it ran with and those that differ from the defaults
//                               (src/search/settings.ts)
//   GET  /api/search/options  the models the screen offers (and which are configured), sources (and which have stock),
//                             the suppliers' category paths and the shared categories with counts, the paths no shared
//                             category covers
// An answer carries a searchId of its own: the grades of that search come back with it (src/grades), and the journal of
// searches keeps the search under it (src/search/journal.ts), written after the answer is made, not waited for. Its paid
// actions go into the ledger of AI costs under it (src/costs/ledger.ts) before the answer, and so do those of a search
// that failed after a paid call; no answer carries amounts or tokens, from which the list price and the owner's markup
// could be read (owner's decision 2026-12-01).
// Behind the login, registered in the signed-in scope of src/app.ts. A user's paid searches are limited per minute on top
// of the daily budgets. The body and the reference photo are never logged: Fastify's request line has no body
// (src/app.ts, requestLine), and an error's message is logged without long base64. Of the body a search's line has the
// filters by their codes and numbers (loggedFilters), the settings changed and the conditions asked to hold by their
// names, with the counts of the answer, never the text or a photo.
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { RateLimiter } from "../auth/rate-limit.js";
import { signedInUser } from "../auth/routes.js";
import { InputRejected, ProviderError } from "../embeddings/api.js";
import type { CostLedger, Spend } from "../costs/ledger.js";
import { BudgetReached } from "../embeddings/batch.js";
import { ModelNotConfigured, SearchInputError, SearchTimedOut } from "./errors.js";
import type { FeatureCheck } from "./feature-check.js";
import { journalEntry, journalErrorKind, journalFailure, type SearchJournal } from "./journal.js";
import type { QueryParse } from "./query-parse.js";
import {
  parseSearchBody, SEARCH_BODY_LIMIT_BYTES, type SearchBody, searchBodySchema, type SearchInput, searchSettingsOf,
} from "./request.js";
import { DEFAULT_SCOPE } from "./scope.js";
import type { ListTimeout, SearchResponse, SearchService } from "./search.js";
import { changedSettings, CODE_DEFAULT_SETTINGS } from "./settings.js";
import type { SearchSettingsService } from "./settings-store.js";
import type { SearchFilters } from "./store.js";

// Claude's reading of the text (up to 10 s, src/search/query-parse.ts), then the embedding provider's call with its
// retries (30 s); past this the client gets 504 rather than a hanging request
const SEARCH_TIMEOUT_MS = 40_000;
// A person searches up to about 10 times a minute; a script with a stolen session is held well below the daily budgets
const DEFAULT_RATE_PER_MINUTE = 20;
const MINUTE_MS = 60_000;
// A provider's refusal may quote its input: a base64 run this long is cut from the logged message
const LOGGED_BASE64 = /[A-Za-z0-9+/=]{100,}/g;
const CLIENT_ERROR = 400;

interface Failure {
  statusCode: number;
  message: string;
}

// The errors a client can act on, with messages of our own: a provider's message may quote its answer. 504 only for
// the search's own deadline: any other error after it keeps its own status.
export function searchFailure(error: unknown, signal: AbortSignal): Failure | undefined {
  if (error instanceof SearchInputError) return { statusCode: 400, message: error.message };
  if (error instanceof BudgetReached) return { statusCode: 429, message: "the daily search budget is spent (SEARCH_BUDGET_USD)" };
  if (error instanceof ModelNotConfigured) return { statusCode: 503, message: "this embedding model is not configured" };
  if (signal.aborted && error === signal.reason) {
    return { statusCode: 504, message: "the providers did not answer in time" };
  }
  if (error instanceof SearchTimedOut) return { statusCode: 504, message: "the search took too long" };
  // Google answers a wrong key with 400 too, so a refusal is logged as an error (below), not as the client's mistake
  if (error instanceof InputRejected) return { statusCode: 422, message: "the embedding provider refused the input" };
  if (error instanceof ProviderError) return { statusCode: 502, message: "the embedding provider failed" };
  return undefined;
}

// The parse without the text or its English: the body is never logged
function loggedParse(parse: QueryParse | null): Record<string, unknown> | null {
  if (!parse) return null;
  if (parse.status === "unavailable") return { model: parse.model, status: parse.status, reason: parse.reason, message: parse.message };
  return { model: parse.model, status: parse.status, usage: parse.usage, dropped: parse.dropped };
}

// A feature check by its counts or the reason it failed: neither the phrase nor the texts it read
function loggedCheck(check: FeatureCheck): Record<string, unknown> {
  if (check.status === "unavailable") return { model: check.model, status: check.status, reason: check.reason, message: check.message };
  return { model: check.model, status: check.status, checked: check.checked, fits: check.fits, against: check.against, usage: check.usage };
}

interface LoggedSearch {
  logged: Record<string, unknown>;
  warnings: string[];
  // The API rejected our request (parameters, model, key): every search will be without the parse until it is fixed
  isParseRejected: boolean;
}

// The filters by their codes and numbers, enough to run the search again without the database's log (owner's decision
// 2026-12-08): the schema holds each to a pattern, a list or a range (src/search/request.ts). A supplier's category
// paths are strings of any content, so only their count. Every filter is named here: one added to the search does not
// compile until it is. Nothing of the text or the photo.
export function loggedFilters(filters: SearchFilters): Record<keyof SearchFilters, unknown> {
  const { scope = DEFAULT_SCOPE, sources, categories, sharedCategories, minStock, offers, volumeMl, materials, sizeCm } = filters;
  return { scope, sources, categories: categories?.length, sharedCategories, minStock, offers, volumeMl, materials, sizeCm };
}

// listTimeouts: the queries of its lists that ran past their timeouts (src/search/search.ts, ListTimeout), each a
// warning: the search answered, and the database was slow
export function loggedSearch(response: SearchResponse, listTimeouts: ListTimeout[] = []): LoggedSearch {
  const parse = response.queryParse;
  const logged = { model: response.model, lists: response.lists, results: response.results.length,
    isComplete: response.isComplete, ...(response.exact?.conditions.length ? { exact: response.exact } : {}),
    ...(listTimeouts.length ? { listTimeouts } : {}), queryParse: loggedParse(parse),
    featureChecks: response.featureChecks.map(loggedCheck), tookMs: response.tookMs };
  const isLeftOut = listTimeouts.some(({ outcome }) => outcome === "left-out");
  const warnings = [
    ...(isLeftOut ? ["a list ran past its timeout and was left out, the results may be incomplete"] : []),
    ...(response.isComplete || isLeftOut ? [] : ["a list through the index stopped short, the results may be incomplete"]),
    ...(listTimeouts.some(({ outcome }) => outcome === "index")
      ? ["a count or an exact list ran past its timeout, the list went through the index"] : []),
    ...(parse?.status === "unavailable" ? ["the text was not parsed and went as it is"] : []),
    ...(response.featureChecks.some((check) => check.status === "unavailable") ? ["a feature check failed, its order stayed"] : []),
    ...(response.nameMatchFailure === undefined ? [] : [`the name match failed, the order went without it: ${response.nameMatchFailure}`]),
    ...(response.countFailures?.length ? [`the exact conditions went without a count: ${response.countFailures.join("; ")}`] : []),
  ];
  return { logged, warnings, isParseRejected: parse?.status === "unavailable" && parse.reason === "rejected" };
}

// The answer as the browser gets it, field by field, so a field the server adds for itself stays on the server: the
// spends left out, Claude's tokens taken off the reading and the checks (JSON drops an undefined field)
export function browserAnswer(response: SearchResponse) {
  const { model, lists, isComplete, hasCloseMatch, queryParse, tookMs, featureChecks, exact, results } = response;
  return {
    model, lists, isComplete, hasCloseMatch, tookMs, exact, results,
    queryParse: queryParse && { ...queryParse, usage: undefined },
    featureChecks: featureChecks.map((check) => ({ ...check, usage: undefined })),
  };
}

// input unset: the body was refused before it was read, so nothing of it is known. listTimeouts: what the lists' queries
// had run past by the failure, the one that failed the search among them
export function loggedFailure(error: unknown, input: SearchInput | undefined, statusCode: number,
  listTimeouts: ListTimeout[] = []): Record<string, unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return {
    statusCode, model: input?.model, hasText: Boolean(input?.text), hasImage: Boolean(input?.image),
    filters: input && loggedFilters(input.filters), exactConditions: input?.exactConditions,
    ...(listTimeouts.length ? { listTimeouts } : {}),
    error: { type: error instanceof Error ? error.name : typeof error, message: message.replace(LOGGED_BASE64, "<base64>") },
  };
}

// journal unset: the searches are kept nowhere; settings unset: the code's defaults hold; costs unset: no ledger
export function registerSearchRoutes(app: FastifyInstance, service: SearchService, ratePerMinute = DEFAULT_RATE_PER_MINUTE,
  journal?: SearchJournal, settings?: Pick<SearchSettingsService, "read">, costs?: CostLedger): void {
  const limiter = new RateLimiter(ratePerMinute, MINUTE_MS);

  app.post<{ Body: SearchBody }>("/api/search", {
    bodyLimit: SEARCH_BODY_LIMIT_BYTES,
    schema: { body: searchBodySchema },
    // A user already at the limit is refused before a body of up to 21 MB is read and checked; the count itself waits
    // for the checks below, so a refused body costs no search
    onRequest: async (request, reply) => {
      const userId = signedInUser(request).id;
      const waitSeconds = limiter.wait(String(userId));
      if (waitSeconds === null) return;
      request.log.warn({ userId, waitSeconds }, "search refused: too many in a minute");
      await reply.code(429).header("retry-after", waitSeconds).send({ error: "too many searches in a minute" });
    },
  }, async (request, reply) => {
    const signal = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const searchId = randomUUID();
    // A failed write of the costs loses their rows, not the answer: the log keeps them (the server's, the owner's)
    const recordCosts = (spends: Spend[]) => costs?.recordSearch(searchId, spends).catch((error: unknown) => {
      request.log.error({ searchId, spends, error: journalErrorKind(error) }, "ai costs: the search's costs were not written");
    });
    let input: SearchInput | undefined;
    // What the search has paid so far, as it pays (src/search/spends.ts)
    let paid: Spend[] = [];
    // The lists' queries past their timeouts so far, for the line of a search that answers or fails
    const listTimeouts: ListTimeout[] = [];
    try {
      const { defaults } = settings ? await settings.read() : { defaults: CODE_DEFAULT_SETTINGS };
      const used = searchSettingsOf(request.body, defaults);
      const changed = changedSettings(used, defaults);
      input = parseSearchBody(request.body, used);
      // After the body's checks: only what would be paid for counts
      const userId = signedInUser(request).id;
      const waitSeconds = limiter.take(String(userId));
      if (waitSeconds !== null) {
        request.log.warn({ userId, waitSeconds }, "search refused: too many in a minute");
        return await reply.code(429).header("retry-after", waitSeconds).send({ error: "too many searches in a minute" });
      }
      const searched = input;
      const response = await service.search(searched, signal, (spends) => {
        paid = spends;
      }, (timeout) => {
        listTimeouts.push(timeout);
      });
      const { logged: loggedResponse, warnings, isParseRejected } = loggedSearch(response, listTimeouts);
      // The filters, and the settings a user changed for this search, by name and value: nothing of the query
      const logged = { ...loggedResponse, filters: loggedFilters(searched.filters),
        changedSettings: Object.fromEntries(changed.map((key) => [key, used[key]])) };
      if (isParseRejected) request.log.error({ searchId, ...logged }, `search: ${warnings.join("; ")}`);
      else if (warnings.length) request.log.warn({ searchId, ...logged }, `search: ${warnings.join("; ")}`);
      else request.log.info({ searchId, ...logged }, "search");
      await recordCosts(response.spends);
      // A failed write loses the row, not the answer, and says so in the log
      void journal?.record(() => journalEntry(searchId, userId, searched, response, used, listTimeouts)).catch((error: unknown) => {
        request.log.error(journalFailure(searchId, error), "search journal: the search was not written");
      });
      return { searchId, ...browserAnswer(response), settings: used, changedSettings: changed };
    } catch (error) {
      // A search that failed after a paid call (Claude's reading before the provider's failure, the vectors before the
      // timeout) is billed for what it had paid by then, as an answered one is; a call that answers later is not (the
      // search's onPaid). Its searchId stays in the log and the ledger, never in the answer or the journal. An error after
      // an answered search's write writes the same rows again, which adds nothing.
      const spent = paid;
      await recordCosts(spent);
      const isPaid = spent.some((spend) => spend.listUsd > 0);
      const failure = searchFailure(error, signal);
      if (!failure) {
        // Fastify logs the error itself under the same reqId
        if (isPaid) request.log.error({ searchId }, "search failed after a paid call");
        if (listTimeouts.length) {
          request.log.error({ filters: input && loggedFilters(input.filters), listTimeouts },
            "search failed after its lists ran past their timeouts");
        }
        throw error;
      }
      const logged = { ...(isPaid ? { searchId } : {}), ...loggedFailure(error, input, failure.statusCode, listTimeouts) };
      if (failure.statusCode === CLIENT_ERROR) request.log.warn(logged, "search refused");
      else request.log.error(logged, "search failed");
      return reply.code(failure.statusCode).send({ error: failure.message });
    }
  });

  app.get("/api/search/options", () => service.options());
}
