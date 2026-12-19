import { Cube, File, FileText, Plus } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";

import { describeTarget, ENGINES } from "../engines";
import type { FoundDatabase } from "../useFoundDatabases";

/** Databases the project seems to use, one click away. */
export function FoundDatabases({
  found,
  rootPath,
  onAdd,
}: {
  found: FoundDatabase[];
  rootPath: string;
  onAdd: (found: FoundDatabase) => void;
}) {
  if (found.length === 0) return null;
  return (
    <section
      aria-label="Found databases"
      className="max-h-56 shrink-0 overflow-y-auto border-t border-border-subtle px-1.5 py-1.5"
    >
      <h3 className="px-1.5 pb-1 text-ui-2xs text-fg-subtle">Found for this project</h3>
      {found.map((item) => {
        const isFile = item.kind === "file";
        const isDocker = !isFile && item.server.source === "Docker";
        const Icon = isFile ? File : isDocker ? Cube : FileText;
        const name = isFile ? item.path.slice(rootPath.length + 1) : item.server.name;
        const title = isFile
          ? item.path
          : `${ENGINES[item.server.engine].label}, ${describeTarget({
              ...item.server.spec,
              engine: item.server.engine,
            })}`;
        return (
          <Button
            key={item.key}
            variant="ghost"
            title={title}
            onClick={() => onAdd(item)}
            className="group/found h-6.5 w-full justify-start gap-1.5 px-1.5 font-mono text-ui-xs font-normal"
          >
            <Icon size={13} className="shrink-0" />
            <span className="min-w-0 truncate text-fg-default">{name}</span>
            {!isFile && (
              <span className="min-w-0 truncate text-ui-2xs text-fg-subtle">
                {item.server.source}
              </span>
            )}
            <Plus
              size={12}
              className="ml-auto shrink-0 opacity-0 group-hover/found:opacity-100 group-focus-visible/found:opacity-100"
            />
          </Button>
        );
      })}
    </section>
  );
}
