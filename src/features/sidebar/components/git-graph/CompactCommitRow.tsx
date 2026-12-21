import { Tag } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { cn } from "@/shared/lib/utils";
import { GraphRail } from "../GraphRail";
import type { GraphRow } from "../lib/gitGraphLayout";
import { COMPACT_ROW_HEIGHT } from "./constants";
import { authorInitials, authorTint, relativeDate } from "./format";
import type { GitLogEntry } from "./types";
import { useUiSize } from "@/theme/useUiMetrics";

export function CompactCommitRow({
  commit,
  active,
  isHead,
  graphRow,
  maxLaneCount,
  onClick,
}: {
  commit: GitLogEntry;
  active: boolean;
  isHead: boolean;
  graphRow: GraphRow | null;
  maxLaneCount: number;
  onClick: () => void;
}) {
  const uiSize = useUiSize();
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      className={cn(
        "group h-full w-full items-stretch justify-start gap-1 pr-2 pl-0 text-left font-normal text-fg-default",
        active && "bg-bg-active",
      )}
    >
      <div className="flex shrink-0 items-center">
        {graphRow ? (
          <GraphRail
            row={graphRow}
            rowHeight={uiSize(COMPACT_ROW_HEIGHT)}
            maxLaneCount={maxLaneCount}
            active={active}
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <span
          className={cn(
            "truncate text-ui-sm leading-tight",
            active ? "font-medium text-fg-default" : "text-fg-default/90",
          )}
          title={commit.subject}
        >
          {commit.subject || <span className="text-fg-muted">(no subject)</span>}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-ui-2xs text-fg-subtle">
          <span
            className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full font-mono text-ui-3xs font-bold text-fg-inverse uppercase"
            style={{ backgroundColor: authorTint(commit.author_email || commit.author) }}
            title={commit.author}
          >
            {authorInitials(commit.author)}
          </span>
          <span className="min-w-0 truncate">{commit.author || "Unknown"}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">{relativeDate(commit.timestamp_secs)}</span>
          {commit.tags.map((tag) => (
            <Badge key={tag} variant="secondary" className="max-w-24 truncate" title={`Tag ${tag}`}>
              <Tag weight="bold" />
              {tag}
            </Badge>
          ))}
          {isHead && (
            <span className="shrink-0 rounded-full bg-accent-subtle px-1.5 font-medium text-primary">
              HEAD
            </span>
          )}
          <span className="ml-auto shrink-0 font-mono">{commit.short_sha.slice(0, 7)}</span>
        </span>
      </div>
    </Button>
  );
}
