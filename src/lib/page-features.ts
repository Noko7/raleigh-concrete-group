// One section per page that no other page has, so Google sees distinct pages rather than one template with the
// keyword swapped. Keyed by URL path. Same business rules as the rest of site-data: no price figures, warranty
// or licensing claims.

export type FeatureTable = {
  kind: "table";
  heading: string;
  // One sentence that answers the search on its own, ahead of the table (the part Google quotes).
  lead: string;
  columns: string[];
  rows: string[][];
  links?: { label: string; href: string }[];
};

// Photos of our own jobs. Captions describe the look in plain words: no supplier pattern or color names, which
// change from catalog to catalog.
export type FeatureGallery = {
  kind: "gallery";
  heading: string;
  lead: string;
  photos: { src: string; caption: string }[];
};

export type FeatureCards = {
  kind: "cards";
  heading: string;
  lead: string;
  cards: { title: string; body: string }[];
  links?: { label: string; href: string }[];
};

export type PageFeature = FeatureTable | FeatureGallery | FeatureCards;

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
    kind: "gallery",
    heading: "Stamped Concrete Colors & Patterns",
    lead: "Every stamped job gets the pattern and colors you pick, matched to your house.",
    // Not here: the gray squared-stone patio, already this page's hero photo.
    photos: [
      { src: "/images/stamped_patio.png", caption: "Dark gray flagstone-look patio" },
      { src: "/images/stampted_patio_2.png", caption: "Round patio in a fan pattern" },
      { src: "/images/decorative_stamped_back_porch.png", caption: "Tan flagstone-look back patio" },
      { src: "/images/decorative_stamped_driveway.png", caption: "Driveway with a star inlay" },
    ],
  },

  "/services/concrete-driveway-repair": {
    kind: "table",
    heading: "Can a Cracked Driveway Be Repaired?",
    lead: "Often not for long: spreading cracks and sunken sections usually mean the base under the slab has moved, and replacement is the longer-lasting fix.",
    columns: ["What you see", "What it means"],
    rows: [
      [
        "Cracks that have widened, spread or split the slab into pieces",
        "The base underneath has moved. Filler treats the symptom, and the cracks open back up.",
      ],
      [
        "Sunken, heaved or tilted sections",
        "The base under that section has settled or washed out, so a patch on top has nothing solid to sit on.",
      ],
      [
        "Edges breaking off, water pooling on the slab, or an old, thin slab",
        "Older driveways were often poured thin over poor base with poor drainage. A new reinforced slab on a compacted, graded base usually outlasts a patch.",
      ],
    ],
    links: [
      { label: "Driveway replacement in Raleigh", href: "/raleigh/concrete-driveways" },
      { label: "Concrete removal & replacement", href: "/services/concrete-removal-replacement" },
    ],
  },

  "/services/commercial-flatwork": {
    kind: "cards",
    heading: "For Property Managers & HOAs",
    lead: "Commercial flatwork scoped in writing and scheduled around the people using the site.",
    cards: [
      {
        title: "A Written Quote",
        body: "Every commercial job starts with a free written quote for the work, so you know what's included before anyone breaks ground.",
      },
      {
        title: "Access Kept Open",
        body: "Staging, pours and cure time are planned in phases so entrances and parking stay usable wherever the site allows.",
      },
    ],
  },

  "/services/concrete-removal-replacement": {
    kind: "cards",
    heading: "What a Tear-Out and Re-Pour Includes",
    lead: "One crew handles the whole job, from breaking up the old slab to the final cleanup.",
    cards: [
      {
        title: "Demo & Haul-Off",
        body: "The old concrete is broken up, loaded out and hauled away, so nothing is left on your property.",
      },
      {
        title: "Base & Drainage",
        body: "The base is re-graded and compacted and drainage is fixed before the new pour, so the new slab doesn't fail the way the old one did.",
      },
      {
        title: "Fresh Pour",
        body: "A new slab is formed, poured and finished on the prepared base, then the site is cleaned up.",
      },
    ],
    links: [{ label: "Concrete driveway replacement in Raleigh", href: "/raleigh/concrete-driveways" }],
  },
};
