// "Create a manager for your business" (orgChart.createManager): when the
// Home lead sees someone describe their business or ask for work across it,
// it offers ONE agent that runs it, as a show_ui create_manager button it
// names itself ("Riyadh Shop Manager"). The manager starts with no
// departments: it adds them behind one approval when work needs them. Pure
// module, shared with the web app.

export const MANAGER_NAME_MAX = 60;
export const MANAGER_CHARTER_MAX = 600;
export const DEPARTMENT_NAME_MAX = 40;
export const DEPARTMENT_CHARTER_MAX = 300;
export const DEPARTMENT_AGENTS_MAX = 4;

export const MANAGER_ABOUT_MAX = 120;
export const MANAGER_IDEAS_MAX = 6;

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

export interface ManagerDraft {
  charter: string;
  departmentIdeas: string[];
  name: string;
}

export interface ManagerOffer {
  /** What the business is, in the owner's words ("your phone shop in Riyadh"). */
  about?: string;
  /** Departments the lead expects it to need first (names only). */
  departments?: readonly string[];
  name: string;
}

/**
 * The manager the Home lead offered (a show_ui create_manager button): the
 * lead names it and the business; nothing here guesses from the text.
 */
export const managerDraft = (offer: ManagerOffer): ManagerDraft => ({
  name: offer.name.trim().slice(0, MANAGER_NAME_MAX),
  charter:
    `Runs ${offer.about?.trim() || "the owner's business"} so they don't have to. Owns every outcome, hands each piece to the right department, adds a department (with the owner's yes) when work needs one, and reports back in plain words.`.slice(
      0,
      MANAGER_CHARTER_MAX
    ),
  departmentIdeas: [
    ...new Set(
      (offer.departments ?? [])
        .map((name) => name.trim().slice(0, DEPARTMENT_NAME_MAX))
        .filter((name) => name.length > 0)
    ),
  ].slice(0, MANAGER_IDEAS_MAX),
});

/** A preset by name ("website", "Customer Service"), if there is one. */
export const departmentPreset = (name: string): DepartmentPreset | undefined =>
  DEPARTMENT_PRESETS.find(
    (preset) => preset.name.toLowerCase() === name.trim().toLowerCase()
  );
