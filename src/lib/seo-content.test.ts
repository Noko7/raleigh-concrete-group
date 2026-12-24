// Search titles, descriptions and per-page sections: lengths Google shows whole, no two pages chasing the same
// phrase, and the business rule of no price figures.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { pageFeatures } from "./page-features.ts";
import {
  cityServicePairs,
  commercialNav,
  getCityServiceContent,
  getServiceFaqs,
  isCityServicePair,
  localBlurb,
  locations,
  residentialNav,
  services,
} from "./site-data.ts";

// "Raleigh NC", "Raleigh, NC", "in Raleigh": the phrase a /raleigh/<slug> page owns. The brand name doesn't count.
const RALEIGH_PHRASE = /Raleigh,? NC|\bin Raleigh\b/;

test("every service has a title of at most 60 characters and a description of at most 155", () => {
  for (const s of services) {
    assert.ok(s.metaTitle.length > 0 && s.metaTitle.length <= 60, `${s.slug} title is ${s.metaTitle.length} chars`);
    assert.ok(
      s.metaDescription.length >= 110 && s.metaDescription.length <= 155,
      `${s.slug} description is ${s.metaDescription.length} chars`,
    );
  }
});

test("city and city-service pages have a description Google shows whole", () => {
  for (const p of cityServicePairs) {
    const d = getCityServiceContent(p.location, p.service)!.metaDescription;
    assert.ok(d.length >= 110 && d.length <= 155, `${p.location}/${p.service} description is ${d.length} chars`);
  }
  for (const l of Object.values(locations)) {
    const d = l.metaDescription ?? l.description;
    assert.ok(d.length >= 110 && d.length <= 155, `${l.key} description is ${d.length} chars`);
  }
});

test("a service card on another city's page doesn't say Raleigh", () => {
  for (const s of services) assert.doesNotMatch(localBlurb(s.blurb, "Cary"), /\bin Raleigh\b/, s.slug);
  assert.equal(localBlurb("Walls in Raleigh and across the Triangle.", "Cary"), "Walls in Cary and across the Triangle.");
});

test("no two pages share a title or a description", () => {
  const titles = [
    ...services.map((s) => s.metaTitle),
    ...cityServicePairs.map((p) => getCityServiceContent(p.location, p.service)!.metaTitle),
  ];
  assert.equal(new Set(titles).size, titles.length);
  const descriptions = [
    ...services.map((s) => s.metaDescription),
    ...cityServicePairs.map((p) => getCityServiceContent(p.location, p.service)!.metaDescription),
    ...Object.values(locations).map((l) => l.metaDescription ?? l.description),
  ];
  assert.equal(new Set(descriptions).size, descriptions.length);
});

test("a service with its own Raleigh page leaves the Raleigh phrase to that page", () => {
  for (const s of services.filter((s) => isCityServicePair("raleigh", s.slug))) {
    assert.doesNotMatch(s.metaTitle, RALEIGH_PHRASE, s.slug);
    assert.equal(s.h1, undefined, `${s.slug} sets an h1`);
  }
});

test("the Raleigh driveway page targets driveway replacement", () => {
  const page = getCityServiceContent("raleigh", "concrete-driveways")!;
  assert.equal(page.metaTitle, "Concrete Driveway Replacement Raleigh NC | Free Estimates");
  assert.equal(page.heading, "Concrete Driveway Replacement in Raleigh, NC");
  assert.ok(page.metaDescription.length <= 155);
});

test("titles that override the default stay at 60 characters or fewer", () => {
  for (const p of cityServicePairs) {
    const page = getCityServiceContent(p.location, p.service)!;
    if (page.metaTitle.endsWith("| Raleigh Concrete Group")) continue; // the default
    assert.ok(page.metaTitle.length <= 60, `${p.location}/${p.service} title is ${page.metaTitle.length} chars`);
  }
});

test("each page section belongs to a page that exists", () => {
  for (const path of Object.keys(pageFeatures)) {
    const [, first, second] = path.split("/");
    const exists =
      first === "services" ? services.some((s) => s.slug === second) : isCityServicePair(first, second);
    assert.ok(exists, path);
  }
});

test("no price figures in titles, descriptions or page sections", () => {
  const text = JSON.stringify([services.map((s) => [s.metaTitle, s.metaDescription]), pageFeatures]);
  assert.doesNotMatch(text, /\$\s?\d|\d+\s?(dollars|per square foot)/i);
});

// The owner's rules for what the site says: no lifting, no crack sealing, no resurfacing, no ADA claims, no
// supplier names or catalogs, and no claims nobody has confirmed (cheaper than stone, top-rated, settle-proof,
// bidding to spec sections). URLs included.
test("public copy never offers what the business doesn't do", () => {
  const copy = JSON.stringify([
    services,
    services.map((s) => getServiceFaqs(s.slug)),
    cityServicePairs.map((p) => {
      const { service: _service, locationKey: _key, ...page } = getCityServiceContent(p.location, p.service)!;
      return page;
    }),
    Object.values(pageFeatures),
    Object.values(locations),
    [...residentialNav, ...commercialNav].map((n) => n.label),
  ]);
  for (const banned of [
    /resurfac/i,
    /overlay/i,
    /mudjack/i,
    /\blift(s|ing|ed)? (settl|sunk|sinking|concrete|the slab)/i,
    /seal(s|ing|ed)? (the |your )?cracks?\b|crack seal/i,
    /\bADA\b/,
    /sika|ashlar/i,
    /fraction of the|price tag|top-rated|settle-proof|cool-deck/i,
    /spec sections?|line by line|03 30 00|general contractor/i,
  ]) {
    assert.doesNotMatch(copy, banned);
  }
});
