// "Create a manager for your business" (orgChart.createManager): someone
// says "I have a phone shop in Riyadh" and gets ONE agent, "Riyadh Shop
// Manager", that runs the business. It starts with no departments: it adds
// them (Marketing, Website, Operations...) behind one approval when work
// needs them. Pure module: the web app imports it to spot a business in what
// the person typed and to show the manager it would create.

export const MANAGER_NAME_MAX = 60;
export const MANAGER_CHARTER_MAX = 600;
export const DEPARTMENT_NAME_MAX = 40;
export const DEPARTMENT_CHARTER_MAX = 300;
export const DEPARTMENT_AGENTS_MAX = 4;

/** Kinds of business people name, as the word they use. */
const BUSINESS_WORDS = [
  "shop",
  "store",
  "boutique",
  "business",
  "company",
  "startup",
  "agency",
  "restaurant",
  "cafe",
  "café",
  "bakery",
  "salon",
  "barbershop",
  "clinic",
  "pharmacy",
  "gym",
  "studio",
  "hotel",
  "brand",
  "practice",
  "firm",
  "workshop",
  "garage",
] as const;

const OWNERSHIP =
  /\b(?:i|we)\s+(?:have|own|run|manage|opened|started|just opened|just started)\b|\bmy\s+(?:own\s+)?(?:\w+\s+){0,3}(?:shop|store|boutique|business|company|startup|agency|restaurant|cafe|café|bakery|salon|barbershop|clinic|pharmacy|gym|studio|hotel|brand|practice|firm|workshop|garage)\b/iu;
const BUSINESS_PHRASE = new RegExp(
  `\\b(?:an?|my|our)\\s+(?<qualifier>(?:[\\p{L}-]+\\s+){0,2}?)(?<kind>${BUSINESS_WORDS.join("|")})\\b(?:\\s+in\\s+(?<place>\\p{Lu}[\\p{L}-]+(?:\\s+\\p{Lu}[\\p{L}-]+)?))?`,
  "iu"
);
const FILLER = /^(?:small|little|own|new|local|online|tiny|big|family)$/iu;
const WHITESPACE = /\s+/gu;

const titleCase = (text: string): string =>
  text
    .split(WHITESPACE)
    .filter((word) => word.length > 0)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");

export interface BusinessInfo {
  /** "shop", "restaurant"... */
  kind: string;
  /** "Riyadh" from "in Riyadh". */
  place?: string;
  /** "phone" from "a phone shop". */
  qualifier?: string;
}

/**
 * The business someone describes ("I have a phone shop in Riyadh"), or null
 * when the text isn't about running a business.
 */
export const detectBusiness = (text: string): BusinessInfo | null => {
  const trimmed = text.trim();
  if (!OWNERSHIP.test(trimmed)) {
    return null;
  }
  const match = BUSINESS_PHRASE.exec(trimmed);
  const kind = match?.groups?.kind?.toLowerCase();
  if (!kind) {
    return null;
  }
  const qualifier = (match?.groups?.qualifier ?? "")
    .trim()
    .split(WHITESPACE)
    .filter((word) => word.length > 0 && !FILLER.test(word))
    .join(" ");
  const place = match?.groups?.place?.trim();
  return {
    kind,
    ...(qualifier ? { qualifier: qualifier.toLowerCase() } : {}),
    ...(place ? { place } : {}),
  };
};

/** "Riyadh Shop Manager", "Phone Shop Manager", "Bakery Manager". */
export const managerName = (info: BusinessInfo): string => {
  const kind = info.kind === "business" ? "Business" : titleCase(info.kind);
  const lead = info.place ?? (info.qualifier ? titleCase(info.qualifier) : "");
  return `${lead ? `${lead} ` : ""}${kind} Manager`.slice(0, MANAGER_NAME_MAX);
};

/** The plain name of the business: "your phone shop in Riyadh". */
const businessLabel = (info: BusinessInfo): string =>
  `${info.qualifier ? `${info.qualifier} ` : ""}${info.kind}${info.place ? ` in ${info.place}` : ""}`;

export interface DepartmentPreset {
  agents: { name: string; purpose: string }[];
  charter: string;
  name: string;
}

/** Departments a manager can add on demand, in the order it suggests them. */
export const DEPARTMENT_PRESETS: readonly DepartmentPreset[] = [
  {
    name: "Marketing",
    charter:
      "Gets the word out: posts, posters, offers and ads, in the business's own voice. Nothing is published or paid for without a yes.",
    agents: [
      {
        name: "Content Writer",
        purpose: "Writes posts, captions and offers.",
      },
      {
        name: "Poster Designer",
        purpose: "Makes posters and images for offers and posts.",
      },
      {
        name: "Brand Checker",
        purpose: "Checks every piece before it goes out.",
      },
    ],
  },
  {
    name: "Website",
    charter:
      "Keeps the website and online store up to date: products, prices, pages and fixes. Changes go live only after a check.",
    agents: [
      {
        name: "Site Builder",
        purpose: "Updates pages, products and prices.",
      },
      {
        name: "Site Checker",
        purpose: "Checks every change before it goes live.",
      },
    ],
  },
  {
    name: "Operations",
    charter:
      "Tracks the day to day: stock, orders, suppliers and the daily numbers the owner fills in.",
    agents: [
      {
        name: "Tracker",
        purpose: "Keeps stock, orders and daily numbers up to date.",
      },
      {
        name: "Ops Checker",
        purpose: "Spots gaps, low stock and mistakes in the numbers.",
      },
    ],
  },
  {
    name: "Customer service",
    charter:
      "Answers customers: messages, reviews, returns and repairs, kindly and fast. Nothing is promised or refunded without a yes.",
    agents: [
      {
        name: "Support Writer",
        purpose: "Drafts replies to customers and reviews.",
      },
      { name: "Reply Checker", purpose: "Checks replies before they're sent." },
    ],
  },
  {
    name: "Analytics",
    charter:
      "Turns sales and visits into a short weekly picture: what sells, what doesn't, what to do next.",
    agents: [
      { name: "Analyst", purpose: "Reads the numbers and finds what changed." },
      {
        name: "Report Writer",
        purpose: "Writes the short weekly summary in plain words.",
      },
    ],
  },
];

/** The departments a manager of `info` suggests first (names only). */
export const departmentIdeasFor = (info: BusinessInfo): string[] => {
  const ideas = DEPARTMENT_PRESETS.map((preset) => preset.name);
  if (
    ["restaurant", "cafe", "café", "bakery", "salon", "clinic", "gym"].includes(
      info.kind
    )
  ) {
    return [
      "Marketing",
      "Customer service",
      "Operations",
      "Website",
      "Analytics",
    ];
  }
  return ideas;
};

export interface ManagerDraft {
  charter: string;
  departmentIdeas: string[];
  name: string;
}

/** The manager "I have a phone shop in Riyadh" gets. */
export const managerDraft = (info: BusinessInfo): ManagerDraft => ({
  name: managerName(info),
  charter:
    `Runs the owner's ${businessLabel(info)} so they don't have to. Owns every outcome, hands each piece to the right department, adds a department (with the owner's yes) when work needs one, and reports back in plain words.`.slice(
      0,
      MANAGER_CHARTER_MAX
    ),
  departmentIdeas: departmentIdeasFor(info),
});

/** A preset by name ("website", "Customer Service"), if there is one. */
export const departmentPreset = (name: string): DepartmentPreset | undefined =>
  DEPARTMENT_PRESETS.find(
    (preset) => preset.name.toLowerCase() === name.trim().toLowerCase()
  );

/** Words that put an ask in a department's area. */
const AREA_WORDS: readonly { area: string; words: RegExp }[] = [
  {
    area: "Marketing",
    words:
      /\b(?:marketing|posts?|posters?|ads?|advert\w*|instagram|tiktok|facebook|social media|promot\w*|campaign|newsletter|flyers?)\b/iu,
  },
  {
    area: "Website",
    words:
      /\b(?:website|web ?site|site|online store|landing page|web page|seo)\b/iu,
  },
  {
    area: "Operations",
    words:
      /\b(?:stock|inventory|orders?|suppliers?|shipping|deliver\w*|track\w*|daily numbers|expenses?)\b/iu,
  },
  {
    area: "Customer service",
    words:
      /\b(?:customers?|support|complaints?|reviews?|whatsapp|replies|messages from)\b/iu,
  },
  {
    area: "Analytics",
    words:
      /\b(?:analytics|reports?|sales numbers|revenue|dashboard|metrics)\b/iu,
  },
  {
    area: "Finance",
    words: /\b(?:tax(?:es)?|accounting|invoices?|bookkeep\w*|payroll)\b/iu,
  },
  {
    area: "Hiring",
    words: /\b(?:hire|hiring|recruit\w*|cashier|staff|job post)\b/iu,
  },
];

/** Asks that touch this many areas are a manager's job. */
export const MANY_AREAS = 3;

/** The departments an ask touches, in a stable order. */
export const areasIn = (text: string): string[] =>
  AREA_WORDS.filter(({ words }) => words.test(text)).map(({ area }) => area);

export interface ManagerOffer {
  /** The areas a several-area ask touches (empty for a described business). */
  areas: string[];
  ideas: string[];
  name: string;
}

/**
 * Whether to offer "Create a manager for your business" for what someone
 * wrote: they described their business, or asked for something spanning
 * several areas (marketing, the website, stock...). Null otherwise.
 */
export const managerOffer = (text: string): ManagerOffer | null => {
  const info = detectBusiness(text);
  if (info) {
    return {
      name: managerName(info),
      ideas: departmentIdeasFor(info),
      areas: [],
    };
  }
  const areas = areasIn(text);
  if (areas.length < MANY_AREAS) {
    return null;
  }
  return { name: "Business Manager", ideas: areas, areas };
};
