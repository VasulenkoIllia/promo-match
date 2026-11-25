// Links from supplier feeds (photos) are fetched by the worker inside the server's Docker networks. A feed is the
// supplier's data, not ours: a link to a name that resolves to this machine, a private network or a cloud's metadata
// address is refused before the request. The fetch resolves the name again, so a name whose DNS answers differently
// the second time could still pass: the request is then https on port 443 with a valid certificate and no redirect
// followed, which reaches little (a check at connect time needs a dispatcher of its own, left for later).
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { UrlFetch } from "./http.js";

export type LookupAll = (host: string) => Promise<string[]>;

// The host resolves to an address a supplier's CDN never has
export class NotPublicHost extends Error {
  override name = "NotPublicHost";
}

// Nowhere on the internet: this machine, private and shared networks, link-local (cloud metadata), multicast and reserved
const NOT_PUBLIC_V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
];
// IPv4-compatible and NAT64 addresses, 6to4 and Teredo can carry a private IPv4 inside; site-local and documentation
const NOT_PUBLIC_V6: [string, number][] = [
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];
// A CDN's name is asked again after this, not for each of its thousands of photos; at most this many names are kept
const PUBLIC_HOST_TTL_MS = 5 * 60_000;
const MAX_CHECKED_HOSTS = 1_000;

const notPublic = new BlockList();
for (const [network, prefix] of NOT_PUBLIC_V4) notPublic.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of NOT_PUBLIC_V6) notPublic.addSubnet(network, prefix, "ipv6");

// BlockList matches an IPv4-mapped IPv6 address (::ffff:10.0.0.1) against the IPv4 ranges too
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  return version !== 0 && !notPublic.check(address, version === 4 ? "ipv4" : "ipv6");
}

const systemLookup: LookupAll = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

// fetchUrl, for hosts whose every address is public. A failed lookup throws as a failed request does; the photos of a
// page asking for one name at once share one lookup.
export function publicHostsOnly(fetchUrl: UrlFetch, lookupAll: LookupAll = systemLookup,
  now: () => number = Date.now): UrlFetch {
  // host → when its addresses were found public, oldest first
  const checkedAtMs = new Map<string, number>();
  const checking = new Map<string, Promise<void>>();

  async function check(host: string): Promise<void> {
    const addresses = await lookupAll(host);
    const blocked = addresses.find((address) => !isPublicAddress(address));
    if (!addresses.length || blocked !== undefined) {
      throw new NotPublicHost(`${host} resolves to ${blocked ?? "no address"}, not a public one`);
    }
    checkedAtMs.delete(host);
    checkedAtMs.set(host, now());
    for (const [oldest] of checkedAtMs) {
      if (checkedAtMs.size <= MAX_CHECKED_HOSTS) break;
      checkedAtMs.delete(oldest);
    }
  }

  return async (url, options) => {
    const host = url.hostname.replace(/\.$/, "").toLowerCase();
    const checkedMs = checkedAtMs.get(host);
    if (checkedMs === undefined || now() - checkedMs > PUBLIC_HOST_TTL_MS) {
      let pending = checking.get(host);
      if (!pending) {
        pending = check(host).finally(() => checking.delete(host));
        checking.set(host, pending);
      }
      await pending;
    }
    return fetchUrl(url, options);
  };
}
