import { useEffect, useMemo, useState } from "react";
import { Plus, Trash, Warning } from "@phosphor-icons/react";
import { toast } from "sonner";

import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import { errorText } from "@/shared/lib/errorText";
import { cn } from "@/shared/lib/utils";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import { useAIStore } from "@/shared/stores/ai";
import { refreshCLIStatuses } from "@/shared/stores/ai/cliRefresh";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useOverlayOpen, useOverlayStore } from "@/shared/stores/overlays";
import { useFolderTrustStore } from "@/shared/stores/workspaceSettings/trust";

import { LayoutDiagram } from "../../quickStart/LayoutDiagram";
import {
  presetPaneCount,
  useLayoutPresetsStore,
  type PresetNode,
  type PresetPane,
} from "../layoutPresets";
import { openLayoutPreset } from "../openLayoutPreset";
import { useLayoutTemplates, useProjectTemplatesStore } from "../projectTemplates";
import { losesInProject, templateFileName } from "../templateFile";
import {
  nodeAt,
  removePane,
  repeatPane,
  roomFor,
  setPane,
  setSizes,
  splitPane,
  starterLayouts,
  type Edited,
  type NodePath,
} from "../templateOps";
import { PaneSettings } from "./PaneSettings";
import { TemplateCanvas } from "./TemplateCanvas";

type Scope = "own" | "project";

interface Draft {
  /** Unset for a layout that was not saved yet. */
  id: string | null;
  fileName?: string;
  scope: Scope;
  name: string;
  layout: PresetNode;
  selected: NodePath;
}

const FIRST_AGENT = "anthropic-claude";

function firstPanePath(layout: PresetNode): NodePath {
  return layout.type === "pane" ? [] : [0, ...firstPanePath(layout.children[0])];
}

function draftOf(
  name: string,
  layout: PresetNode,
  from: Partial<Pick<Draft, "id" | "fileName" | "scope">> = {},
): Draft {
  return { id: null, scope: "own", name, layout, selected: firstPanePath(layout), ...from };
}

function useAgentChoices() {
  const manifests = useAIStore((state) => state.cliManifests);
  const statuses = useAIStore((state) => state.cliStatuses);
  const loadManifests = useAIStore((state) => state.loadCLIManifests);

  useEffect(() => {
    if (manifests.length === 0) void loadManifests();
    void refreshCLIStatuses();
  }, [loadManifests, manifests.length]);

  return useMemo(() => {
    const installed = new Set(
      manifests.filter((item) => statuses[item.id]?.installed === true).map((item) => item.id),
    );
    const agentId = installed.has(FIRST_AGENT) ? FIRST_AGENT : [...installed][0];
    const agent: PresetPane = agentId
      ? { type: "pane", start: "cli", cliProviderId: agentId }
      : { type: "pane", start: "shell" };
    return { manifests, installed, agent };
  }, [manifests, statuses]);
}

function LayoutsEditor({ rootPath, initialId }: { rootPath: string; initialId: string | null }) {
  const { own, project, issues } = useLayoutTemplates(rootPath);
  const trusted = useFolderTrustStore((state) => state.rootPath === rootPath && state.trusted);
  const openRoots = useOpenRepositoriesStore((state) => state.paths);
  const close = useOverlayStore((state) => state.close);
  const { manifests, installed, agent } = useAgentChoices();
  const starters = useMemo(() => starterLayouts(agent), [agent]);

  const [draft, setDraft] = useState<Draft>(() => {
    const ownOne = own.find((item) => item.id === initialId);
    if (ownOne) return draftOf(ownOne.name, ownOne.layout, { id: ownOne.id });
    const shared = project.find((item) => item.id === initialId);
    if (shared) {
      const { id, fileName } = shared;
      return draftOf(shared.name, shared.layout, { id, fileName, scope: "project" });
    }
    return draftOf("My layout", starters[0].layout);
  });
  // The installed CLIs can arrive after the dialog opened; an untouched start then gets them.
  const [touched, setTouched] = useState(draft.id !== null);
  useEffect(() => {
    if (!touched) setDraft(draftOf("My layout", starters[0].layout));
  }, [starters, touched]);

  const choose = (next: Draft) => {
    setTouched(true);
    setDraft(next);
  };
  const apply = (edited: Edited) =>
    choose({ ...draft, layout: edited.layout, selected: edited.path });
  const pane = nodeAt(draft.layout, draft.selected);
  const count = presetPaneCount(draft.layout);
  const fileName = templateFileName(draft.name);
  const taken =
    draft.scope === "project" &&
    fileName !== draft.fileName &&
    project.some((item) => item.fileName === fileName);
  const problem = !draft.name.trim()
    ? "Give the layout a name."
    : taken
      ? "The project already has a layout with this name."
      : null;

  /** Saves in the chosen place; a layout that changed places leaves the old one. */
  const save = async (): Promise<Draft | null> => {
    const before = draft;
    const name = draft.name.trim();
    try {
      let saved: Draft;
      if (draft.scope === "project") {
        const replaces = draft.fileName;
        const id = await useProjectTemplatesStore
          .getState()
          .save(rootPath, { name, layout: draft.layout }, replaces);
        if (before.id && !replaces) useLayoutPresetsStore.getState().remove(before.id);
        saved = { ...draft, id, fileName };
      } else if (draft.id && !draft.fileName) {
        useLayoutPresetsStore.getState().update(draft.id, name, draft.layout);
        saved = draft;
      } else {
        const id = useLayoutPresetsStore.getState().save(name, draft.layout);
        if (draft.fileName) {
          await useProjectTemplatesStore.getState().remove(rootPath, draft.fileName);
        }
        saved = { ...draft, id, fileName: undefined };
      }
      choose(saved);
      return saved;
    } catch (err) {
      toast.error(`Could not save the layout: ${errorText(err)}`);
      return null;
    }
  };

  const remove = async () => {
    try {
      if (draft.fileName) {
        await useProjectTemplatesStore.getState().remove(rootPath, draft.fileName);
      } else if (draft.id) {
        useLayoutPresetsStore.getState().remove(draft.id);
      }
      choose(draftOf("My layout", starters[0].layout));
    } catch (err) {
      toast.error(`Could not delete the layout: ${errorText(err)}`);
    }
  };

  const openNow = async () => {
    const saved = await save();
    if (!saved) return;
    close("layouts");
    void openLayoutPreset(rootPath, {
      id: saved.id ?? "layout",
      name: saved.name.trim(),
      layout: saved.layout,
    });
  };

  const listItem = (key: string, name: string, layout: PresetNode, next: Draft) => (
    <Button
      key={key}
      variant="ghost"
      aria-current={draft.id !== null && draft.id === next.id ? "true" : undefined}
      onClick={() => choose(next)}
      className={cn(
        "h-auto w-full min-w-0 flex-col items-stretch gap-1 px-2 py-2 text-left font-normal",
        draft.id !== null && draft.id === next.id && "bg-bg-active",
      )}
    >
      <LayoutDiagram layout={layout} />
      <span className="truncate text-ui-xs text-fg-default">{name}</span>
    </Button>
  );
  const heading = "px-2 pt-2 text-ui-2xs font-medium text-fg-subtle";

  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Layouts"
        className="flex w-48 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border-subtle p-2"
      >
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => choose(draftOf("My layout", agent))}
        >
          <Plus size={14} />
          New layout
        </Button>
        {own.length > 0 && <span className={heading}>Yours</span>}
        {own.map((item) =>
          listItem(
            item.id,
            item.name,
            item.layout,
            draftOf(item.name, item.layout, { id: item.id }),
          ),
        )}
        {(project.length > 0 || issues.length > 0) && (
          <span className={heading}>{getWorkspaceName(rootPath)}</span>
        )}
        {project.map(({ id, name, layout, fileName: file }) =>
          listItem(
            id,
            name,
            layout,
            draftOf(name, layout, { id, fileName: file, scope: "project" }),
          ),
        )}
        {issues.map((issue) => (
          <p
            key={issue.fileName}
            className="flex gap-1.5 px-2 text-ui-2xs break-words text-status-warning"
          >
            <Warning size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            {issue.fileName}: {issue.error}
          </p>
        ))}
        <span className={heading}>Start from</span>
        {starters.map((item) =>
          listItem(item.name, item.name, item.layout, draftOf(item.name, item.layout)),
        )}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <Input
            value={draft.name}
            onChange={(event) => choose({ ...draft, name: event.target.value })}
            aria-label="Name of the layout"
            className="h-8 max-w-64"
          />
          <SegmentedControl<Scope>
            label="Who gets the layout"
            value={draft.scope}
            onValueChange={(scope) => choose({ ...draft, scope })}
            options={[
              { value: "own", label: "Only me" },
              { value: "project", label: "Project" },
            ]}
          />
          <span className="text-ui-xs text-fg-subtle tabular-nums">
            {count} {count === 1 ? "pane" : "panes"}
          </span>
        </div>
        {draft.scope === "project" && (
          <p className="text-ui-xs text-fg-muted">
            Saved as .pragma/layouts/{fileName}, for everyone who works on the project.
            {losesInProject(draft.layout) &&
              " Accounts and other repositories are left out, since they exist on this computer only."}
            {!trusted && " Pragma shows project layouts in trusted folders only."}
          </p>
        )}
        <div className="flex min-h-0 flex-1 gap-4">
          <div className="min-w-0 flex-1">
            <TemplateCanvas
              layout={draft.layout}
              selected={draft.selected}
              manifests={manifests}
              onSelect={(selected) => choose({ ...draft, selected })}
              onResize={(path, sizes) =>
                choose({ ...draft, layout: setSizes(draft.layout, path, sizes) })
              }
            />
          </div>
          <aside aria-label="Selected pane" className="w-60 shrink-0 overflow-y-auto">
            {pane?.type === "pane" && (
              <PaneSettings
                pane={pane}
                manifests={manifests}
                installed={installed}
                rootPath={rootPath}
                openRoots={openRoots}
                forProject={draft.scope === "project"}
                room={roomFor(draft.layout)}
                removable={count > 1}
                onChange={(next) =>
                  choose({ ...draft, layout: setPane(draft.layout, draft.selected, next) })
                }
                onSplit={(direction) => apply(splitPane(draft.layout, draft.selected, direction))}
                onRepeat={(times) => apply(repeatPane(draft.layout, draft.selected, times))}
                onRemove={() => apply(removePane(draft.layout, draft.selected))}
              />
            )}
          </aside>
        </div>
        <div className="flex items-center gap-2">
          {draft.id && (
            <Button
              variant="ghost"
              size="sm"
              className="text-fg-muted hover:text-status-error"
              onClick={() => void remove()}
            >
              <Trash size={14} />
              Delete
            </Button>
          )}
          <span className="flex-1 text-right text-ui-xs text-status-warning" role="status">
            {problem}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={problem !== null}
            onClick={() =>
              void save().then((saved) => saved && toast.success(`Saved "${saved.name.trim()}"`))
            }
          >
            Save
          </Button>
          <Button size="sm" disabled={problem !== null} onClick={() => void openNow()}>
            Save and open
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Puts layouts together by hand: what each pane starts, where it stands and how large it is. */
export function LayoutsDialog() {
  const isOpen = useOverlayOpen("layouts");
  const target = useOverlayStore((state) => (state.active === "layouts" ? state.target : null));
  const close = useOverlayStore((state) => state.close);
  const rootPath = useFileExplorerStore((state) => state.rootPath);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && close("layouts")}>
      <DialogContent className="flex h-[min(720px,86vh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1040px]">
        <div className="border-b border-border-subtle px-4 py-3">
          <DialogTitle>Layouts</DialogTitle>
          <DialogDescription>
            Click a pane to choose what it starts, drag the edges to size it.
          </DialogDescription>
        </div>
        {rootPath ? (
          <LayoutsEditor rootPath={rootPath} initialId={target} />
        ) : (
          <p className="m-auto text-ui-sm text-fg-muted">Open a folder to build a layout for it.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
