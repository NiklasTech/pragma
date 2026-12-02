import type { UIMessage } from "@ai-sdk/react";
import { useMemo } from "react";

import { AGENT_TOOL_NAMES } from "@/features/agent/tools";
import { ChildSessionCard } from "@/features/ai/children/ChildSessionCard";
import { readSpawnOutput } from "@/features/ai/children/spawnOutput";

import { buildAssistantTimeline, taskCompleteSummary, type TimelineItem } from "./timelineItems";
import { MessageResponse } from "./Message";
import { ReasoningBlock } from "./ReasoningBlock";
import { SubagentCard } from "./SubagentCard";
import { ToolInvocationBlock } from "./ToolInvocationBlock";
import { WorkingIndicator } from "./WorkingIndicator";
import { useSessionFolder } from "./useSessionFolder";

interface AssistantTimelineProps {
  message: UIMessage;
  streaming: boolean;
  showThinking: boolean;
}

function isFinishedTool(item: TimelineItem | undefined): boolean {
  return (
    item?.kind === "tool" &&
    (item.invocation.state === "output-available" || item.invocation.state === "output-error")
  );
}

export function AssistantTimeline({ message, streaming, showThinking }: AssistantTimelineProps) {
  const items = useMemo(() => buildAssistantTimeline(message), [message]);
  const root = useSessionFolder();
  const last = items[items.length - 1];
  const isWaiting = streaming && (!last || isFinishedTool(last));

  return (
    <>
      {items.map((item, index) => {
        const isLast = index === items.length - 1;

        if (item.kind === "reasoning") {
          return (
            <ReasoningBlock
              key={item.key}
              reasoning={item.text}
              streaming={streaming && isLast}
              defaultOpen={showThinking}
            />
          );
        }

        if (item.kind === "text") {
          return (
            <MessageResponse key={item.key} streaming={streaming && isLast}>
              {item.text}
            </MessageResponse>
          );
        }

        if (item.kind === "subagent") {
          return <SubagentCard key={item.key} subagent={item.subagent} />;
        }

        const summary = taskCompleteSummary(item.invocation);
        const answeredLater = items.slice(index + 1).some((next) => next.kind === "text");
        if (summary && !answeredLater) {
          return (
            <MessageResponse key={item.key} streaming={false}>
              {summary}
            </MessageResponse>
          );
        }

        const child =
          item.invocation.toolName === AGENT_TOOL_NAMES.spawnSession &&
          item.invocation.state === "output-available"
            ? readSpawnOutput(item.invocation.output)
            : null;
        if (child) {
          return (
            <ChildSessionCard key={item.key} sessionId={child.sessionId} title={child.title} />
          );
        }

        return (
          <ToolInvocationBlock
            key={item.key}
            toolCallId={item.invocation.toolCallId}
            toolName={item.invocation.toolName}
            state={item.invocation.state}
            input={item.invocation.input}
            output={item.invocation.output}
            errorText={item.invocation.errorText}
            title={item.invocation.title}
            active={streaming}
            toolMetadata={item.invocation.toolMetadata}
            root={root}
          />
        );
      })}
      {isWaiting && <WorkingIndicator label="Working" />}
    </>
  );
}
