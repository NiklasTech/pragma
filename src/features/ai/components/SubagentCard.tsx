import {
  CaretRight,
  CheckCircle,
  Circle,
  Spinner,
  UsersThree,
  XCircle,
} from "@phosphor-icons/react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/components/ui/collapsible";
import type { SubagentData, SubagentStatus, SubagentTool } from "@/shared/lib/ai/subagentTracker";
import { cn } from "@/shared/lib/utils";

import { MessageResponse } from "./Message";

const STATUS_LABELS: Record<SubagentStatus, string> = {
  running: "working",
  waiting: "waiting for you",
  done: "done",
  cancelled: "stopped",
  failed: "failed",
};

function ToolRow({ tool }: { tool: SubagentTool }) {
  return (
    <li className="flex min-w-0 items-center gap-2 text-ui-xs text-fg-muted">
      {tool.status === "running" ? (
        <Spinner size={11} className="shrink-0 animate-spin motion-reduce:animate-none" />
      ) : tool.status === "failed" ? (
        <XCircle size={11} weight="fill" className="shrink-0 text-status-error" />
      ) : (
        <CheckCircle size={11} weight="fill" className="shrink-0 text-fg-subtle" />
      )}
      <span className="truncate font-mono" title={tool.title}>
        {tool.title}
      </span>
    </li>
  );
}

/** A subagent the agent started on its own: its task, the tools it ran and what it answered. */
export function SubagentCard({ subagent }: { subagent: SubagentData }) {
  const running = subagent.status === "running" || subagent.status === "waiting";
  const name = subagent.title ?? "Subagent";
  const summary = subagent.description ?? subagent.prompt?.split("\n")[0];

  return (
    <Collapsible className="my-1 rounded-xl border border-border-subtle bg-bg-surface">
      <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors hover:bg-bg-hover">
        <UsersThree size={15} className="shrink-0 text-fg-muted" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-mono text-ui-sm text-fg-default" title={name}>
            {name}
          </span>
          {summary && (
            <span className="truncate text-ui-2xs text-fg-subtle" title={summary}>
              {summary}
            </span>
          )}
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-1.5 font-mono text-ui-2xs text-fg-subtle",
            running && "text-primary",
            subagent.status === "failed" && "text-status-error",
          )}
        >
          {running ? (
            <Spinner size={11} className="animate-spin motion-reduce:animate-none" />
          ) : (
            <Circle size={7} weight="fill" />
          )}
          {STATUS_LABELS[subagent.status]}
          {subagent.tools.length > 0 && ` · ${subagent.tools.length} tools`}
        </span>
        <CaretRight
          size={11}
          className="shrink-0 text-fg-subtle transition-transform duration-(--motion-fast) group-data-[panel-open]:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 border-t border-border-subtle px-3 py-2">
        {subagent.prompt && (
          <p className="max-h-32 overflow-y-auto text-ui-xs whitespace-pre-wrap text-fg-muted">
            {subagent.prompt}
          </p>
        )}
        {subagent.tools.length > 0 && (
          <ul className="flex flex-col gap-1">
            {subagent.tools.map((tool) => (
              <ToolRow key={tool.id} tool={tool} />
            ))}
          </ul>
        )}
        {subagent.text && (
          <div className="min-w-0 text-ui-sm wrap-anywhere">
            <MessageResponse streaming={running}>{subagent.text}</MessageResponse>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
