// The caller's address for the per-address limits of signing in and of the links' pages. On the server the chain is
// Cloudflare, Traefik, this app (docs/deployment.md, «Застосунок за Traefik»); the same rule as gps_crm on that host.
import { BlockList, isIP } from "node:net";
import type { FastifyRequest } from "fastify";

// Cloudflare's published ranges (cloudflare.com/ips-v4 and /ips-v6, read 2026-11-07). Hard-coded: a fetch at start would
// let somebody else's website stop this app, and the list changes once in years.
export const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
] as const;

// No zone id (fe80::1%eth0), no port, no list: isIP alone lets a zone id through
const ADDRESS_ONLY = /^[0-9a-f:.]+$/i;
const IPV4_MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;
const IPV6_GROUPS = 8;
const NETWORK_GROUPS = 4;
// An IPv4 tail of an IPv6 address (64:ff9b::192.0.2.1) takes two groups
const IPV4_TAIL_GROUPS = 2;
const BYTE = 256;
// The /96 before an IPv4 inside IPv6: ::ffff:0:0 mapped, 64:ff9b:: the well-known NAT64 prefix (RFC 6052)
const EMBEDDED_PREFIX_GROUPS = 6;
const MAPPED_MARK = 0xffff;
const NAT64_PREFIX = [0x64, 0xff9b];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [network = "", prefix = ""] = range.split("/");
  cloudflare.addSubnet(network, Number(prefix), network.includes(":") ? "ipv6" : "ipv4");
}

function familyOf(address: string): "ipv4" | "ipv6" | null {
  if (!ADDRESS_ONLY.test(address)) return null;
  const version = isIP(address);
  if (version === 4) return "ipv4";
  return version === 6 ? "ipv6" : null;
}

// BlockList matches an IPv4-mapped IPv6 address (::ffff:104.16.0.1) against the IPv4 ranges too
export function isCloudflare(address: string): boolean {
  const family = familyOf(address);
  return family !== null && cloudflare.check(address, family);
}

// Traefik does not trust X-Forwarded-For from outside (no forwardedHeaders) and puts there the peer it saw, so request.ip
// is a Cloudflare edge, or the caller itself when a request reached the server directly. Cloudflare overwrites
// CF-Connecting-IP, so the header counts only when the peer is one of its edges: anyone else who sends it is counted by
// their own address.
export function clientAddress(request: Pick<FastifyRequest, "ip" | "headers">): string {
  const peer = request.ip;
  if (!isCloudflare(peer)) return peer;
  const claimed = request.headers["cf-connecting-ip"];
  const value = (Array.isArray(claimed) ? claimed[0] : claimed)?.trim();
  return value && familyOf(value) ? value : peer;
}

function groupsOf(part: string): string[] {
  return part === "" ? [] : part.split(":");
}

// The eight 16-bit groups of an IPv6 address that familyOf has passed, an IPv4 tail taking two
function hextetsOf(address: string): number[] {
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = groupsOf(head);
  const right = tail === undefined ? [] : groupsOf(tail);
  const rightWidth = right.reduce((width, group) => width + (group.includes(".") ? IPV4_TAIL_GROUPS : 1), 0);
  const groups = tail === undefined
    ? left
    : [...left, ...new Array<string>(IPV6_GROUPS - left.length - rightWidth).fill("0"), ...right];
  return groups.flatMap((group) => {
    if (!group.includes(".")) return [Number.parseInt(group, 16)];
    const [a = 0, b = 0, c = 0, d = 0] = group.split(".").map(Number);
    return [a * BYTE + b, c * BYTE + d];
  });
}

// An IPv4 inside an IPv6 address, whichever way it is written: mapped (::ffff:0:0/96) or NAT64 (64:ff9b::/96), so
// ::ffff:cb00:7105 is 203.0.113.5 and not one network shared by every caller written that way
function embeddedIpv4(hextets: number[]): string | undefined {
  const head = hextets.slice(0, EMBEDDED_PREFIX_GROUPS);
  const isMapped = head.every((group, index) => group === (index === EMBEDDED_PREFIX_GROUPS - 1 ? MAPPED_MARK : 0));
  const isNat64 = head.every((group, index) => group === (NAT64_PREFIX[index] ?? 0));
  if (!isMapped && !isNat64) return undefined;
  return hextets.slice(EMBEDDED_PREFIX_GROUPS).flatMap((group) => [Math.floor(group / BYTE), group % BYTE]).join(".");
}

// A rented server gets a whole /64 of IPv6 and can take a new address for every try, so its network counts as one
// caller. IPv4, an IPv4 inside IPv6 and anything that is not an address are counted as they are.
export function attemptKey(address: string): string {
  const mapped = IPV4_MAPPED.exec(address)?.[1];
  if (mapped) return mapped;
  if (familyOf(address) !== "ipv6") return address;
  const hextets = hextetsOf(address);
  const ipv4 = embeddedIpv4(hextets);
  if (ipv4) return ipv4;
  return `${hextets.slice(0, NETWORK_GROUPS).map((group) => group.toString(16)).join(":")}::/64`;
}

// The key of the per-address limits
export function attemptAddress(request: Pick<FastifyRequest, "ip" | "headers">): string {
  return attemptKey(clientAddress(request));
}
