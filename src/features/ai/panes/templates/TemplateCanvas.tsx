import { Button } from "@/shared/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/shared/components/ui/resizable";
import { cn } from "@/shared/lib/utils";
import type { CLIManifest } from "@/shared/stores/ai";

import type { PresetNode, PresetPane } from "../layoutPresets";
import type { NodePath } from "../templateOps";
import { PaneIcon, paneWords } from "./paneLook";

interface CanvasProps {
  layout: PresetNode;
  selected: NodePath;
  manifests: readonly CLIManifest[];
  onSelect: (path: NodePath) => void;
  onResize: (path: NodePath, sizes: number[]) => void;
}

const keyOf = (path: NodePath) => `template-${path.join("-") || "root"}`;

function Cell({
  pane,
  path,
  selected,
  manifests,
  onSelect,
}: Omit<CanvasProps, "layout" | "onResize"> & { pane: PresetPane; path: NodePath }) {
  const active = keyOf(path) === keyOf(selected);
  const { title, detail } = paneWords(pane, manifests);
  return (
    <Button
      variant="ghost"
      aria-pressed={active}
      onClick={() => onSelect(path)}
      className={cn(
        "flex h-full w-full min-w-0 flex-col gap-1.5 rounded-[8px] bg-bg-well p-2 font-normal ring-1 ring-inset",
        active ? "ring-2 ring-primary" : "ring-border-subtle hover:ring-border",
        pane.start === "empty" && "border-dashed opacity-70",
      )}
    >
      <PaneIcon pane={pane} manifests={manifests} />
      <span className="max-w-full truncate text-ui-sm text-fg-default">{title}</span>
      {detail && (
        <span className="max-w-full truncate text-ui-2xs text-fg-subtle" title={detail}>
          {detail}
        </span>
      )}
    </Button>
  );
}

function Node({ path, ...props }: CanvasProps & { path: NodePath }) {
  const { layout, onResize } = props;
  if (layout.type === "pane") return <Cell {...props} pane={layout} path={path} />;
  const count = layout.children.length;

  return (
    <ResizablePanelGroup
      // Another number of panes is another split; the sizes then start over from the layout.
      key={`${keyOf(path)}-${count}`}
      id={keyOf(path)}
      orientation={layout.direction}
      onLayoutChanged={(sizes, meta) => {
        if (!meta.isUserInteraction) return;
        onResize(
          path,
          layout.children.map((_, index) => sizes[keyOf([...path, index])] ?? 100 / count),
        );
      }}
    >
      {layout.children.flatMap((child, index) => {
        const childPath = [...path, index];
        return [
          <ResizablePanel
            key={keyOf(childPath)}
            id={keyOf(childPath)}
            defaultSize={`${layout.sizes[index] ?? 100 / count}%`}
            minSize="12%"
          >
            <Node {...props} layout={child} path={childPath} />
          </ResizablePanel>,
          index < count - 1 ? (
            <ResizableHandle
              key={`${keyOf(childPath)}-edge`}
              className="w-1.5 rounded-full hover:bg-fg-subtle/30 aria-[orientation=horizontal]:h-1.5"
            />
          ) : null,
        ];
      })}
    </ResizablePanelGroup>
  );
}

/** The layout as it will look: click a pane to set it up, drag the edges to size it. */
export function TemplateCanvas(props: CanvasProps) {
  return (
    <div className="h-full min-h-0 rounded-[10px] bg-bg-ground p-1.5">
      <Node {...props} path={[]} />
    </div>
  );
}
