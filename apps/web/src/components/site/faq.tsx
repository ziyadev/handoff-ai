import { Add01Icon } from "@hugeicons/core-free-icons";
import { Band } from "#/components/site/band.tsx";
import { Icon } from "#/components/ui/icon.tsx";

const QUESTIONS: readonly { answer: string; question: string }[] = [
  {
    question: "Which coding agents can I use?",
    answer:
      "Claude, Cursor and GitHub Copilot, each on the plan you already have. One is enough to start, and you can give different agents to different roles.",
  },
  {
    question: "Do I need an API key?",
    answer:
      "No. In the desktop app you sign in with your Claude or ChatGPT subscription. If you prefer API keys, those work too.",
  },
  {
    question: "Where does my code go?",
    answer:
      "With the desktop app, the database, the board and the agents run on your computer. Your code leaves it only for the places you connect: GitHub, and the AI provider your agents use.",
  },
  {
    question: "Can an agent merge without me?",
    answer:
      "That's your call. Each thread has a permission mode, from asking about every step to working freely, and each role says whether it may only read, edit code or open pull requests.",
  },
  {
    question: "How do I keep an eye on cost?",
    answer:
      "Every thread shows its cost while it runs, split by agent, and each orchestrator shows what it spent this month. Work never stops halfway because of a cost limit.",
  },
  {
    question: "What if an agent gets stuck?",
    answer:
      "It asks in the thread and shows up under Needs you. Answer in a sentence, or open its session, do the tricky part yourself and hand it back.",
  },
];

export const Faq = () => (
  <Band
    className="nav:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] grid gap-x-16 gap-y-10"
    labelledBy="faq-title"
  >
    <h2 className="site-title text-balance" id="faq-title">
      Fair questions.
    </h2>
    <div className="border-t border-[var(--site-line)]">
      {QUESTIONS.map(({ answer, question }) => (
        <details
          className="group border-b border-[var(--site-line)]"
          key={question}
        >
          <summary className="flex cursor-pointer list-none items-center gap-6 py-5 text-xl font-semibold tracking-[-0.022em] max-sm:text-lg [&::-webkit-details-marker]:hidden">
            {question}
            <Icon
              className="ml-auto size-6 shrink-0 text-[var(--site-dab)] transition-transform duration-200 group-open:rotate-45"
              icon={Add01Icon}
            />
          </summary>
          <p className="max-w-[38em] pb-6 text-[17px] leading-[1.55] text-[var(--site-soft)]">
            {answer}
          </p>
        </details>
      ))}
    </div>
  </Band>
);
