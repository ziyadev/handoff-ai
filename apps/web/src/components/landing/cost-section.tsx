import { CostMock } from "#/components/landing/mocks/cost-mock.tsx";
import { Section, SectionHeader } from "#/components/landing/section.tsx";

interface Fact {
  body: string;
  term: string;
}

const FACTS: Fact[] = [
  {
    term: "Per thread",
    body: "Every worker session and the orchestrator's own model calls count toward the thread.",
  },
  {
    term: "Per month",
    body: "At the monthly cap, no new hand-offs until the 1st (UTC).",
  },
  {
    term: "Ask a human at",
    body: "50%, 70%, 80% or 90% of the cap; you choose.",
  },
];

export const CostSection = () => (
  <Section id="cost" labelledBy="cost-title">
    <div className="wide:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] grid items-center gap-12">
      <div>
        <SectionHeader
          eyebrow="Cost"
          id="cost-title"
          lead="The thread header shows spend as agents report it, split by orchestrator and worker. Set a cap per thread and per month: the orchestrator asks a human at the warning line and stops at the cap."
          title="Know what a thread costs while it runs."
        />
        <dl className="mt-6 flex flex-col gap-3 text-sm">
          {FACTS.map((fact) => (
            <div key={fact.term}>
              <dt className="text-foreground font-medium">{fact.term}</dt>
              <dd className="text-fg-2 mt-0.5 leading-[1.5]">{fact.body}</dd>
            </div>
          ))}
        </dl>
      </div>
      <CostMock />
    </div>
  </Section>
);
