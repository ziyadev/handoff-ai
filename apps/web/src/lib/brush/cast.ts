import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { analytics } from "./agents/analytics.ts";
import { architect } from "./agents/architect.ts";
import { billing } from "./agents/billing.ts";
import { cleanup } from "./agents/cleanup.ts";
import { data } from "./agents/data.ts";
import { designer } from "./agents/designer.ts";
import { docs } from "./agents/docs.ts";
import { fixer } from "./agents/fixer.ts";
import { handoff } from "./agents/handoff.ts";
import { infra } from "./agents/infra.ts";
import { investigator } from "./agents/investigator.ts";
import { mobile } from "./agents/mobile.ts";
import { night } from "./agents/night.ts";
import { performance } from "./agents/performance.ts";
import { qa } from "./agents/qa.ts";
import { release } from "./agents/release.ts";
import { research } from "./agents/research.ts";
import { reviewer } from "./agents/reviewer.ts";
import { scheduler } from "./agents/scheduler.ts";
import { security } from "./agents/security.ts";
import { support } from "./agents/support.ts";
import { tests } from "./agents/tests.ts";
import { translator } from "./agents/translator.ts";
import { triage } from "./agents/triage.ts";
import type { Agent } from "./types.ts";

/** The painted agent behind each library id. */
export const CAST: Record<MarkId, Agent> = {
  analytics,
  architect,
  billing,
  cleanup,
  data,
  designer,
  docs,
  fixer,
  handoff,
  infra,
  investigator,
  mobile,
  night,
  performance,
  qa,
  release,
  research,
  reviewer,
  scheduler,
  security,
  support,
  tests,
  translator,
  triage,
};
