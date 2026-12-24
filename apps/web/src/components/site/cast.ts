import type { MarkId } from "@handoff/backend/convex/marks/stored";

export interface CastMember {
  id: MarkId;
  /** What they do, in the words of someone hiring them. */
  job: string;
  name: string;
}

/** Everyone in the character library, in the order the site shows them. */
export const CAST_LIST: readonly CastMember[] = [
  { id: "handoff", name: "Handoff", job: "Plans the work and hands it out" },
  { id: "investigator", name: "Investigator", job: "Finds the real cause" },
  { id: "fixer", name: "Fixer", job: "Makes the smallest fix that holds" },
  { id: "reviewer", name: "Reviewer", job: "Reads every change twice" },
  { id: "tests", name: "Test writer", job: "Makes sure it stays fixed" },
  { id: "security", name: "Security", job: "Guards secrets and access" },
  { id: "release", name: "Release", job: "Gets it out of the door" },
  { id: "qa", name: "QA", job: "Presses every button" },
  { id: "analytics", name: "Analytics", job: "Explains why a number moved" },
  { id: "architect", name: "Architect", job: "Draws it before it's built" },
  { id: "billing", name: "Billing", job: "Watches invoices and plans" },
  { id: "cleanup", name: "Cleanup", job: "Deletes what nobody uses" },
  { id: "data", name: "Data", job: "Moves tables without losing rows" },
  { id: "designer", name: "Designer", job: "Fixes the pixel you noticed" },
  { id: "docs", name: "Docs", job: "Writes down how it works" },
  { id: "infra", name: "Infra", job: "Keeps the servers standing" },
  { id: "mobile", name: "Mobile", job: "Makes it work on a small screen" },
  { id: "night", name: "Night shift", job: "Works while you sleep" },
  { id: "performance", name: "Performance", job: "Hunts the slow page" },
  { id: "research", name: "Research", job: "Reads so you don't have to" },
  { id: "scheduler", name: "Scheduler", job: "Never forgets a Monday" },
  { id: "support", name: "Support", job: "Turns complaints into threads" },
  { id: "translator", name: "Translator", job: "Ships every language" },
  { id: "triage", name: "Triage", job: "Sorts what matters from noise" },
];
