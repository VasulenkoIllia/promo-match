import { afterEach, describe, expect, it } from "vitest";
import { forgetStartLink, keepStartLink, linkAtAddress, startLinkFor } from "./start-link";

const TOKEN = "A".repeat(43);

describe("linkAtAddress", () => {
  it("takes the token of the screen's link pages", () => {
    expect(linkAtAddress("", "/invite", `#${TOKEN}`)).toEqual({ kind: "invite", hash: `#${TOKEN}`, token: TOKEN });
    expect(linkAtAddress("/new", "/new/invite", `#${TOKEN}`)).toEqual({ kind: "invite", hash: `#${TOKEN}`, token: TOKEN });
    expect(linkAtAddress("/new", "/new/reset/", `#${TOKEN}`)).toEqual({ kind: "reset", hash: `#${TOKEN}`, token: TOKEN });
  });

  it("takes a link page's # without a whole token too, so it leaves the address as well", () => {
    expect(linkAtAddress("/new", "/new/invite", "#short")).toEqual({ kind: "invite", hash: "#short", token: null });
  });

  it("leaves other addresses alone", () => {
    expect(linkAtAddress("/new", "/new/invite", "")).toBeNull();
    expect(linkAtAddress("/new", "/new/users", `#${TOKEN}`)).toBeNull();
    expect(linkAtAddress("/new", "/invite", `#${TOKEN}`)).toBeNull();
    expect(linkAtAddress("/new", "/newer/invite", `#${TOKEN}`)).toBeNull();
    expect(linkAtAddress("", "/new/invite", `#${TOKEN}`)).toBeNull();
  });
});

describe("start link", () => {
  afterEach(forgetStartLink);

  it("gives the kept link to its own page only, until forgotten", () => {
    keepStartLink({ kind: "invite", hash: `#${TOKEN}`, token: TOKEN });
    expect(startLinkFor("reset")).toBeNull();
    expect(startLinkFor("invite")).toEqual({ hash: `#${TOKEN}`, token: TOKEN });
    forgetStartLink();
    expect(startLinkFor("invite")).toBeNull();
  });
});
