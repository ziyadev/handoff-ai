import {
  Analytics01Icon,
  GitPullRequestIcon,
  Pulse01Icon,
} from "@hugeicons/core-free-icons";
import { MockFrame } from "#/components/landing/mock-frame.tsx";
import { TeammatePageMock } from "#/components/landing/mocks/teammate-mock.tsx";
import { WorkingNowMock } from "#/components/landing/mocks/working-now-mock.tsx";
import {
  FeatureItem,
  Section,
  SectionHeader,
} from "#/components/landing/section.tsx";

const PAGE_LABEL =
  "The Fixer agent role page: two threads in progress, recent pull requests and 7-day stats, with the Working now list open.";

export const TeammatesSection = () => (
  <Section id="teammates" labelledBy="teammates-title">
    <SectionHeader
      eyebrow="Teammates"
      id="teammates-title"
      lead="Every orchestrator and agent role has a page: what it is doing now, what it finished, and how it has done over 7 or 30 days. Working now, in the sidebar, lists every agent mid-task across the workspace."
      title="See who is working, on what, right now."
    />
    <div className="relative mt-10 max-sm:mt-8">
      <MockFrame
        fade
        innerClassName="max-h-[640px] wide:max-h-none max-sm:max-h-[720px]"
        label={PAGE_LABEL}
      >
        <TeammatePageMock />
      </MockFrame>
      <WorkingNowMock className="max-wide:hidden absolute bottom-5 left-10 z-[1]" />
    </div>
    <ul className="mt-6 grid gap-4 sm:grid-cols-3">
      <FeatureItem icon={Pulse01Icon} title="Now.">
        The step each agent is on, the thread, how long and the cost so far.
      </FeatureItem>
      <FeatureItem icon={GitPullRequestIcon} title="Recent work.">
        Finished runs with their pull requests, newest first.
      </FeatureItem>
      <FeatureItem icon={Analytics01Icon} title="Stats.">
        Runs, success rate, average duration and spend, for 7 or 30 days.
      </FeatureItem>
    </ul>
  </Section>
);
