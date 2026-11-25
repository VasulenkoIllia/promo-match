import { describe, expect, it } from "vitest";
import { downloadImage } from "../embeddings/image.js";
import type { HttpResult, UrlFetch } from "./http.js";
import { isPublicAddress, NotPublicHost, publicHostsOnly } from "./public-host.js";

const OK: HttpResult = { status: 200, headers: {}, omittedHeaders: [], body: Buffer.alloc(0), durationMs: 0, attempts: 1, retries: [] };
const OPTIONS = { method: "GET" as const, timeoutMs: 1000, maxBytes: 1000 };

function fetchCounting() {
  const asked: string[] = [];
  const fetchUrl: UrlFetch = (url) => {
    asked.push(url.href);
    return Promise.resolve(OK);
  };
  return { asked, fetchUrl };
}

describe("isPublicAddress", () => {
  it("refuses this machine, private networks, link-local and mapped forms of them", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.18.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1",
      "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1",
      "192.0.2.1", "203.0.113.9", "::a00:1", "64:ff9b::a00:1", "2002:a00:1::1", "2001:0:a00:1::1", "fec0::1", "2001:db8::1"]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("lets a CDN's addresses through, and nothing that is not an address", () => {
    for (const address of ["104.16.0.1", "8.8.8.8", "2606:4700::1", "::ffff:8.8.8.8"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
    expect(isPublicAddress("cdn.example")).toBe(false);
  });
});

describe("publicHostsOnly", () => {
  it("fetches a host whose every address is public, and asks the DNS once in a while", async () => {
    const { asked, fetchUrl } = fetchCounting();
    const lookups: string[] = [];
    const clock = { ms: 0 };
    const fetchPublic = publicHostsOnly(fetchUrl, (host) => {
      lookups.push(host);
      return Promise.resolve(["104.16.0.1", "2606:4700::1"]);
    }, () => clock.ms);
    await fetchPublic(new URL("https://cdn.example/a.jpg"), OPTIONS);
    await fetchPublic(new URL("https://CDN.example./b.jpg"), OPTIONS);
    clock.ms = 10 * 60_000;
    await fetchPublic(new URL("https://cdn.example/c.jpg"), OPTIONS);
    expect(asked).toHaveLength(3);
    expect(lookups).toEqual(["cdn.example", "cdn.example"]);
  });

  it("asks the DNS once for the photos of one host asked for at once", async () => {
    const { asked, fetchUrl } = fetchCounting();
    let lookups = 0;
    const fetchPublic = publicHostsOnly(fetchUrl, () => {
      lookups += 1;
      return Promise.resolve(["104.16.0.1"]);
    });
    await Promise.all(["a", "b", "c"].map((name) => fetchPublic(new URL(`https://cdn.example/${name}.jpg`), OPTIONS)));
    expect([lookups, asked.length]).toEqual([1, 3]);
  });

  it.each([
    ["a name of the Docker network", ["172.18.0.3"]],
    ["one private address among public ones", ["104.16.0.1", "10.0.0.5"]],
    ["no address", []],
  ])("refuses %s without a request", async (_title, addresses) => {
    const { asked, fetchUrl } = fetchCounting();
    const fetchPublic = publicHostsOnly(fetchUrl, () => Promise.resolve(addresses));
    await expect(fetchPublic(new URL("https://db/a.jpg"), OPTIONS)).rejects.toThrow(NotPublicHost);
    expect(asked).toEqual([]);
  });
});

describe("downloadImage", () => {
  it("marks a photo failed when its host is not public, deferred when the name does not resolve now", async () => {
    const { fetchUrl } = fetchCounting();
    const signal = new AbortController().signal;
    const privateHost = publicHostsOnly(fetchUrl, () => Promise.resolve(["10.0.0.5"]));
    expect(await downloadImage("https://db/a.jpg", signal, privateHost)).toMatchObject({ kind: "failed" });
    const noAnswer = publicHostsOnly(fetchUrl, () => Promise.reject(new Error("getaddrinfo EAI_AGAIN cdn.example")));
    expect(await downloadImage("https://cdn.example/a.jpg", signal, noAnswer)).toMatchObject({ kind: "deferred" });
  });
});
