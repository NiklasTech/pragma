import type { BackendSubagentReport } from "./protocol";

const STATUSES = ["running", "waiting", "done", "cancelled", "failed"] as const;

export type SubagentStatus = (typeof STATUSES)[number];

function isStatus(value: unknown): value is SubagentStatus {
  return STATUSES.some((status) => status === value);
}

export interface SubagentTool {
  id: string;
  title: string;
  status: "running" | "done" | "failed";
}

/** What a subagent card shows; sent whole on every change, as the data of a `data-subagent` part. */
export interface SubagentData {
  id: string;
  title?: string;
  description?: string;
  prompt?: string;
  status: SubagentStatus;
  text: string;
  tools: SubagentTool[];
}

function statusOf(report: BackendSubagentReport, previous: SubagentStatus): SubagentStatus {
  switch (report.state) {
    case "running":
      return "running";
    case "requires_action":
      return "waiting";
    case "failed":
      return "failed";
    case "idle":
      return report.stop_reason === "cancelled" ? "cancelled" : "done";
    default:
      return previous;
  }
}

/** Collects the reports of the subagents of one turn into what their cards show. */
export class SubagentTracker {
  private readonly subagents = new Map<string, SubagentData>();

  report(report: BackendSubagentReport): SubagentData {
    const known = this.subagents.get(report.id);
    const next: SubagentData = {
      id: report.id,
      title: report.title ?? known?.title,
      description: report.description ?? known?.description,
      prompt: known?.prompt ?? report.prompt,
      status: statusOf(report, known?.status ?? "running"),
      text: known?.text ?? "",
      tools: known?.tools ?? [],
    };
    if (known?.prompt && report.prompt) next.prompt = `${known.prompt}${report.prompt}`;

    const update = report.update;
    if (update?.text) next.text = `${next.text}${update.text}`;
    const tools = new Map(next.tools.map((tool) => [tool.id, tool]));
    for (const call of update?.tool_calls ?? []) {
      const tool = tools.get(call.id);
      tools.set(call.id, {
        id: call.id,
        title: tool?.title ?? call.function.name,
        status: tool?.status ?? "running",
      });
    }
    for (const detail of update?.tool_details ?? []) {
      const tool = tools.get(detail.tool_call_id);
      tools.set(detail.tool_call_id, {
        id: detail.tool_call_id,
        title: detail.title ?? tool?.title ?? "Tool",
        status: tool?.status ?? "running",
      });
    }
    for (const result of update?.tool_results ?? []) {
      const tool = tools.get(result.tool_call_id);
      if (tool) tools.set(tool.id, { ...tool, status: result.is_error ? "failed" : "done" });
    }
    next.tools = [...tools.values()];

    this.subagents.set(report.id, next);
    return next;
  }
}

/** The data of a `data-subagent` message part, or null for anything else. */
export function readSubagentData(data: unknown): SubagentData | null {
  if (typeof data !== "object" || data === null) return null;
  if (!("id" in data) || typeof data.id !== "string") return null;
  if (!("status" in data) || !isStatus(data.status)) return null;
  if (!("tools" in data) || !Array.isArray(data.tools)) return null;
  if (!("text" in data) || typeof data.text !== "string") return null;
  return data as SubagentData;
}
