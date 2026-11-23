import { MockFrame } from "#/components/landing/mock-frame.tsx";
import { SignalsFlowMock } from "#/components/landing/mocks/signals-mock.tsx";
import { Section, SectionHeader } from "#/components/landing/section.tsx";

const FLOW_LABEL =
  "Three incoming signals routed by rules: a Sentry error handed to the Platform orchestrator, a failed Vercel deploy opening a thread, and a PostHog info event ignored.";

export const SignalsSection = () => (
  <Section id="signals" labelledBy="signals-title">
    <SectionHeader
      eyebrow="Signals"
      id="signals-title"
      lead="Connect Sentry, PostHog, GitHub, Vercel, Linear, Grafana or any webhook. Your routing rules decide what happens to each signal: open a thread, hand it to a specialist orchestrator, notify someone, or ignore it."
      title="Alerts become threads, routed to the team that owns them."
    />
    <MockFrame className="mt-10 max-sm:mt-8" label={FLOW_LABEL}>
      <SignalsFlowMock />
    </MockFrame>
  </Section>
);
