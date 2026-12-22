import { DotsThree } from "@phosphor-icons/react";

import { useAgentFilesStore } from "@/features/ai/store/agentSheetStore";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE, IconButton } from "@/shared/components/ui/icon-button";
import { useLayoutStore } from "@/shared/layout/store";
import { formatShortcut, getIsMac, type ShortcutActionId } from "@/shared/lib/shortcuts";
import { cn } from "@/shared/lib/utils";
import { useUiMode } from "@/shared/mode";
import { HISTORY_TAB_ID, useEditorStore } from "@/shared/stores/editor";
import { useGitStore } from "@/shared/stores/git";
import { useSettingsStore } from "@/shared/stores/settings";

import { toggleSidebarView } from "./showSidebarView";
import { primarySidebarViews, secondarySidebarViews, type SidebarView } from "./sidebarViews";

const VIEW_SHORTCUTS: Partial<Record<SidebarView["id"], ShortcutActionId>> = {
  search: "search.findInFiles",
  git: "view.gitHistory",
};

/** The number of changed files, small in the corner of the changes icon. */
function ChangeCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-0 right-0 min-w-3 px-px text-center font-mono text-ui-3xs text-fg-muted tabular-nums"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function ViewButton({ view, active }: { view: SidebarView; active: boolean }) {
  const changes = useGitStore((state) =>
    view.id === "git-status" ? (state.snapshot?.changed_files.length ?? 0) : 0,
  );
  const shortcutId = VIEW_SHORTCUTS[view.id];
  const binding = useSettingsStore((state) => (shortcutId ? state.shortcuts[shortcutId] : null));

  return (
    <span className="relative inline-flex shrink-0">
      <IconButton
        icon={view.icon}
        label={
          changes > 0 ? `${view.label}, ${changes} ${changes === 1 ? "file" : "files"}` : view.label
        }
        shortcut={binding ? formatShortcut(binding, getIsMac()) : undefined}
        side="right"
        weight={active ? "fill" : "regular"}
        aria-pressed={active}
        data-drawer-toggle
        className={cn("size-8", active && "bg-bg-active text-fg-default")}
        onClick={() => toggleSidebarView(view.id)}
      />
      <ChangeCount count={changes} />
    </span>
  );
}

/// Every view of the project, one click away wherever you are; the rarer ones by name in a menu.
export function RailViews() {
  const inAgents = useUiMode() === "agents";
  const tab = useLayoutStore((state) => state.sidebar.tab);
  const collapsed = useLayoutStore((state) => state.sidebar.collapsed);
  const overAgents = useAgentFilesStore((state) => state.open);
  const historyShown = useEditorStore((state) => state.activeTabId === HISTORY_TAB_ID);
  const open = inAgents ? overAgents : !collapsed;
  const isActive = (view: SidebarView) =>
    view.id === "git" ? historyShown && !inAgents : open && tab === view.id;
  // A view from the menu stays in the rail while it is open, so it can be closed there too.
  const extra = secondarySidebarViews.find(isActive);

  return (
    <div role="group" aria-label="Views" className="flex shrink-0 flex-col items-center gap-0.5">
      {[...primarySidebarViews, ...(extra ? [extra] : [])].map((view) => (
        <ViewButton key={view.id} view={view} active={isActive(view)} />
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton
              icon={DotsThree}
              label="More views"
              side="right"
              weight="bold"
              data-drawer-toggle
              className="size-8"
            />
          }
        />
        <DropdownMenuContent side="right" sideOffset={8} align="start" className="min-w-42">
          {secondarySidebarViews.map((view) => (
            <DropdownMenuItem key={view.id} onClick={() => toggleSidebarView(view.id)}>
              <view.icon size={ICON_SIZE.sm} />
              {view.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
