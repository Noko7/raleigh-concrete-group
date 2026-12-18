// One section per page that no other page has, so Google sees distinct pages rather than one template with the
// keyword swapped. Keyed by URL path. Same business rules as the rest of site-data: no price figures, warranty
// or licensing claims.
import { stampPatternGuideUrl } from "./site-data.ts";

export type FeatureTable = {
  kind: "table";
  heading: string;
  // One sentence that answers the search on its own, ahead of the table (the part Google quotes).
  lead: string;
  columns: string[];
  rows: string[][];
  links?: { label: string; href: string }[];
};

export type FeaturePatterns = {
  kind: "patterns";
  heading: string;
  lead: string;
  looks: { look: string; suits: string; patterns: string[]; href: string }[];
};

export type FeatureCards = {
  kind: "cards";
  heading: string;
  lead: string;
  cards: { title: string; body: string }[];
};

export type PageFeature = FeatureTable | FeaturePatterns | FeatureCards;

// Page numbers of each pattern family in the supplier's guide, so a card opens on the right page.
const guidePage = (page: number) => `${stampPatternGuideUrl}#page=${page}`;

export const pageFeatures: Record<string, PageFeature> = {
  "/raleigh/concrete-driveways": {
    kind: "table",
    heading: "What Sets the Price of a Raleigh Driveway",
    lead: "Square footage, slab thickness, finish and tear-out set the price of a Raleigh concrete driveway.",
    columns: ["Choice", "Option", "Best for", "Effect on price"],
    rows: [
      ["Size", "Square footage", "Every driveway", "The biggest factor: the price scales with the area"],
      ["Slab thickness", "4-inch slab", "Cars, SUVs and everyday parking", "Starting point"],
      ["Slab thickness", "6-inch slab", "Trucks, RVs, trailers and heavy deliveries", "Higher: about 50% more concrete per square foot"],
      ["Finish", "Broom finish", "Grip on sloped lots and in the rain", "Starting point"],
      ["Finish", "Exposed aggregate", "A decorative, textured surface that hides wear", "Higher: extra labor to expose and wash the stone"],
      ["Old driveway", "Tear-out and haul-off", "Replacing a cracked or sinking slab", "Higher: demolition, disposal and base repair"],
    ],
  },

  "/raleigh/stamped-decorative-concrete": {
    kind: "patterns",
    heading: "Stamped Concrete Patterns by Look",
    lead: "Pick the look first: slate, stone, brick, wood plank or a plain stone texture. Then choose the colors.",
    looks: [
      {
        look: "Slate",
        suits: "Squared stone shapes in a random layout. A common pick for back patios.",
        patterns: ["Ashlar Slate", "Majestic Ashlar", "Cottage Slate"],
        href: guidePage(6),
      },
      {
        look: "Stone & Cobblestone",
        suits: "Rounded cobbles and flagstone for a hand-laid look on walkways and entries.",
        patterns: ["Mayan Cobblestone", "Verona Cobblestone", "York Bluestone"],
        href: guidePage(12),
      },
      {
        look: "Brick",
        suits: "Classic brick layouts to match a brick house, porch or chimney.",
        patterns: ["New Brick Herringbone", "New Brick Basket Weave", "Old Chicago Running Bond"],
        href: guidePage(30),
      },
      {
        look: "Wood Plank",
        suits: "Wood-grain planks that won't rot or splinter, for pool surrounds and deck landings.",
        patterns: ["Wood Plank", "Hardwood Planks", "Gilpin's Falls Bridge Plank"],
        href: guidePage(34),
      },
      {
        look: "Stone Texture",
        suits: "Stone texture with no joint pattern, for borders and pool decks.",
        patterns: ["Heavy Stone Texture", "Italian Slate Texture", "Travertine Texture"],
        href: guidePage(40),
      },
    ],
  },

  "/services/concrete-repair-resurfacing": {
    kind: "table",
    heading: "Repair, Resurface or Replace?",
    lead: "The slab underneath decides the fix: sound slabs get repaired or resurfaced, failed ones get replaced.",
    columns: ["What you see", "The fix", "Why"],
    rows: [
      [
        "Hairline or isolated cracks, slab still level",
        "Crack repair",
        "Sealing the cracks keeps water out from under the slab, which is what widens them.",
      ],
      [
        "Flaking, pitting or a worn surface on a solid slab",
        "Resurfacing",
        "A bonded overlay gives the slab a new top surface without tearing it out.",
      ],
      [
        "Sunken or heaved sections, wide or spreading cracks, a crumbling base",
        "Replacement",
        "A patch won't hold over a failed base. It comes out, the base and drainage get fixed, and it's re-poured.",
      ],
    ],
    links: [
      { label: "Driveway replacement in Raleigh", href: "/raleigh/concrete-driveways" },
      { label: "Concrete removal & replacement", href: "/services/concrete-removal-replacement" },
    ],
  },

  "/services/commercial-flatwork": {
    kind: "cards",
    heading: "For General Contractors & Property Managers",
    lead: "We price commercial flatwork against your drawings and spec, and schedule it around the people using the site.",
    cards: [
      {
        title: "Priced to Your Spec",
        body: "Send the drawings and the concrete spec sections, usually 03 30 00 Cast-in-Place Concrete and 32 13 13 Concrete Paving, and the quote follows them line by line.",
      },
      {
        title: "ADA Ramps & Walks",
        body: "Ramps and accessible walks are formed to the slopes on the approved drawings. The 2010 ADA Standards cap ramps at 1:12 and walk cross slopes at 1:48.",
      },
      {
        title: "Access Kept Open",
        body: "Pours are phased so entrances, parking and loading stay usable, and you get the schedule in writing before work starts.",
      },
    ],
  },
};
