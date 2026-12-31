import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { ProfileInputError } from "./errors.js";
import type { ProfileService } from "./store.js";

const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t7" ? { id: 7, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const headers = { cookie: "session=t7" };
const SHA = "ab".repeat(32);

function fakeService(overrides: Partial<ProfileService> = {}) {
  const calls: unknown[][] = [];
  const answer = (...call: unknown[]) => {
    calls.push(call);
    return Promise.resolve({ name: "Anna Muster", photoUrl: null });
  };
  const service: ProfileService = {
    read: (userId) => answer("read", userId),
    saveName: (userId, name) => answer("name", userId, name),
    savePhoto: (userId, bytes) => answer("photo", userId, bytes.toString()),
    removePhoto: (userId) => answer("remove", userId),
    photo: (userId, sha256) => Promise.resolve(userId === 7 && sha256 === SHA ? Buffer.from("jpeg") : null),
    ...overrides,
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const image = (text: string) => `data:image/jpeg;base64,${Buffer.from(text).toString("base64")}`;

describe("/api/profile", () => {
  it("answers nobody without a session", async () => {
    app = buildApp({ auth, profile: fakeService().service });
    for (const [method, url] of [["GET", "/api/profile"], ["DELETE", "/api/profile/photo"], ["GET", `/api/profile/photo/${SHA}.jpg`]] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
  });

  it("reads and changes the session's own user, whoever the body names", async () => {
    const { service, calls } = fakeService();
    app = buildApp({ auth, profile: service });
    await app.inject({ method: "GET", url: "/api/profile", headers });
    await app.inject({ method: "PUT", url: "/api/profile", headers, payload: { name: "  Anna   Muster " } });
    await app.inject({ method: "PUT", url: "/api/profile", headers, payload: { name: " " } });
    await app.inject({ method: "PUT", url: "/api/profile/photo", headers, payload: { image: image("picture") } });
    await app.inject({ method: "DELETE", url: "/api/profile/photo", headers });
    expect(calls).toEqual([["read", 7], ["name", 7, "Anna Muster"], ["name", 7, null], ["photo", 7, "picture"], ["remove", 7]]);
    const other = await app.inject({ method: "PUT", url: "/api/profile", headers, payload: { name: "Anna", userId: 1 } });
    expect(other.statusCode).toBe(400);
  });

  it("refuses a photo that is not a JPEG or PNG", async () => {
    const { service } = fakeService({ savePhoto: () => Promise.reject(new ProfileInputError("the photo cannot be read")) });
    app = buildApp({ auth, profile: service });
    const put = (value: string) => app?.inject({ method: "PUT", url: "/api/profile/photo", headers, payload: { image: value } });
    expect((await put("data:image/svg+xml;base64,PHN2Zy8+"))?.statusCode).toBe(400);
    expect((await put(image("broken")))?.json()).toEqual({ error: "the photo cannot be read" });
  });

  it("gives the photo to keep in the browser, and 404 uncached for another one", async () => {
    app = buildApp({ auth, profile: fakeService().service });
    const found = await app.inject({ method: "GET", url: `/api/profile/photo/${SHA}.jpg`, headers });
    expect([found.statusCode, found.headers["content-type"], found.headers["cache-control"]])
      .toEqual([200, "image/jpeg", "private, max-age=31536000, immutable"]);
    const missing = await app.inject({ method: "GET", url: `/api/profile/photo/${"cd".repeat(32)}.jpg`, headers });
    expect([missing.statusCode, missing.headers["cache-control"]]).toEqual([404, "no-store"]);
  });
});
