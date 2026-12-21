import type { Question } from "@/features/ai/questions/question";

/** The code a question is about, whole, above the command line that has room for one line only. */
export function QuestionCode({ question }: { question: Question }) {
  if (question.kind !== "spawn" || question.approval.code === undefined) return null;
  const { code, description } = question.approval;
  return (
    <section
      aria-label="What would run"
      className="absolute inset-x-3 bottom-full z-20 mb-1.5 flex max-h-[45vh] flex-col rounded-sm bg-bg-sheet p-2.5 shadow-[var(--shadow-md)] ring-1 ring-state-needs-you/40 ring-inset"
    >
      {description && <p className="mb-1.5 text-ui-xs text-fg-muted">{description}</p>}
      <pre
        tabIndex={0}
        className="min-h-0 overflow-auto rounded-sm bg-bg-well p-2 text-ui-xs break-words whitespace-pre-wrap text-fg-default select-text focus-visible:ring-1 focus-visible:ring-border-focus focus-visible:outline-none"
      >
        {code}
      </pre>
    </section>
  );
}
