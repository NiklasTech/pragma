import { useMemo, useSyncExternalStore } from "react";
import { CaretDown, FolderOpen, FolderPlus, Robot, X } from "@phosphor-icons/react";

import { useSessionActivity } from "@/features/ai/notifications/useSessionActivity";
import { RepositoryColorDot } from "@/shared/components/RepositoryColorDot";
import { ActionContextMenu } from "@/shared/components/ui/action-menu";
import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE, IconButton } from "@/shared/components/ui/icon-button";
import { AGENT_STATE_LABELS } from "@/shared/components/ui/status-dot";
import { selectRootFolder } from "@/shared/hooks/useFileExplorer";
import { useCloseRepository } from "@/shared/hooks/useOpenRepositories";
import { middleClickToClose } from "@/shared/lib/middleClick";
import { formatShortcut, getIsMac, REPOSITORY_SELECT_SHORTCUTS } from "@/shared/lib/shortcuts";
import { cn } from "@/shared/lib/utils";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import { useAIStore } from "@/shared/stores/ai";
import { findRepository, useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useSettingsStore } from "@/shared/stores/settings";
import { primaryFolder, type Space } from "@/shared/stores/spaces/model";
import { spaceState } from "@/shell/spaces/spaceSummary";

import { MAX_SHOWN, splitRepositories } from "./shownRepositories";
import { STATE_CELL_CLASSES } from "./SessionMark";
import { SpaceButton } from "./SpaceButton";

const MAX_RECENT = 8;
/** Below this the tabs need the room more than further repositories do. */
const WIDE_WINDOW = "(min-width: 1440px)";

function isWide(): boolean {
  return window.matchMedia(WIDE_WINDOW).matches;
}

function subscribeToWidth(listener: () => void): () => void {
  const query = window.matchMedia(WIDE_WINDOW);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function RepositoryChip({ space, index }: { space: Space; index: number }) {
  const path = primaryFolder(space);
  const sessions = useAIStore((state) => state.chatSessions);
  const activity = useSessionActivity();
  const closeRepository = useCloseRepository();
  const shortcutId = REPOSITORY_SELECT_SHORTCUTS[index];
  const binding = useSettingsStore((state) => (shortcutId ? state.shortcuts[shortcutId] : null));
  const shortcut = binding ? ` (${formatShortcut(binding, getIsMac())})` : "";
  const state = spaceState(space, sessions, activity);
  const close = () => void closeRepository(path);

  return (
    <ActionContextMenu
      menu={() => ({
        head: space.name,
        tone: "idle",
        groups: [
          {
            items: [
              { key: "o", label: "switch to it", onSelect: () => void selectRootFolder(path) },
              { key: "x", label: "close repository", onSelect: close },
            ],
          },
        ],
      })}
    >
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Switch to ${space.name}${state === "idle" ? "" : `, ${AGENT_STATE_LABELS[state].toLowerCase()}`}`}
        title={`${path}${shortcut}`}
        onClick={() => void selectRootFolder(path)}
        {...middleClickToClose(close)}
        className="max-w-36 shrink-0 gap-1.5 px-2 text-ui-xs font-normal text-fg-muted hover:text-fg-default"
      >
        <RepositoryColorDot path={path} />
        <span className="min-w-0 truncate">{space.name}</span>
        {state !== "idle" && (
          <span
            aria-hidden="true"
            className={cn("size-[7px] shrink-0 rounded-[1.5px]", STATE_CELL_CLASSES[state])}
          />
        )}
      </Button>
    </ActionContextMenu>
  );
}

/** Opens another folder, a recent one first. */
function AddRepositoryMenu() {
  const recentFolders = useSettingsStore((state) => state.workspace.recentFolders);
  const paths = useOpenRepositoriesStore((state) => state.paths);
  const recent = useMemo(
    () => recentFolders.filter((path) => !findRepository(paths, path)).slice(0, MAX_RECENT),
    [paths, recentFolders],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <IconButton
            icon={FolderPlus}
            size="sm"
            label="Open repository"
            className="text-fg-subtle"
          />
        }
      />
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem onClick={() => void selectRootFolder()}>
          <FolderOpen size={ICON_SIZE.sm} />
          Open folder…
        </DropdownMenuItem>
        {recent.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Recent</DropdownMenuLabel>
              {recent.map((path) => (
                <DropdownMenuItem
                  key={path}
                  title={path}
                  onClick={() => void selectRootFolder(path)}
                >
                  <span className="truncate">{getWorkspaceName(path)}</span>
                  <span className="ml-auto max-w-32 truncate text-ui-2xs text-fg-subtle">
                    {path}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Repositories that do not fit into the bar. */
function MoreRepositoriesMenu({ spaces }: { spaces: Space[] }) {
  const closeRepository = useCloseRepository();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${spaces.length} more repositories`}
            className="shrink-0 gap-1 px-1.5 text-ui-xs font-normal text-fg-muted"
          >
            +{spaces.length}
            <CaretDown size={10} aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-60">
        {spaces.map((space) => (
          <DropdownMenuItem
            key={space.id}
            title={primaryFolder(space)}
            className="group"
            onClick={() => void selectRootFolder(primaryFolder(space))}
          >
            <RepositoryColorDot path={primaryFolder(space)} />
            <span className="min-w-0 flex-1 truncate">{space.name}</span>
            <IconButton
              icon={X}
              size="sm"
              label={`Close ${space.name}`}
              className="size-5 text-fg-subtle opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                void closeRepository(primaryFolder(space));
              }}
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/// Every open repository side by side: a click switches, the active one opens the spaces overlay.
export function RepositoryBar() {
  const spaces = useOpenRepositoriesStore((state) => state.spaces);
  const activeSpaceId = useOpenRepositoriesStore((state) => state.activeSpaceId);
  const wide = useSyncExternalStore(subscribeToWidth, isWide);
  const { shown, more } = splitRepositories(
    spaces,
    activeSpaceId,
    wide ? MAX_SHOWN.wide : MAX_SHOWN.narrow,
  );

  return (
    <nav aria-label="Repositories" className="flex shrink-0 items-center gap-0.5">
      {activeSpaceId === null && <SpaceButton />}
      {shown.map(({ space, index }) =>
        space.id === activeSpaceId ? (
          <SpaceButton key={space.id} />
        ) : (
          <RepositoryChip key={space.id} space={space} index={index} />
        ),
      )}
      {more.length > 0 && <MoreRepositoriesMenu spaces={more.map((item) => item.space)} />}
      {spaces.length > 0 && <AddRepositoryMenu />}
    </nav>
  );
}

/** The tab menu's entry for everything that runs, whichever repository it belongs to. */
export function AllAgentsItem({ onSelect }: { onSelect: () => void }) {
  return (
    <DropdownMenuItem onClick={onSelect}>
      <Robot size={ICON_SIZE.sm} />
      <span>All running agents</span>
    </DropdownMenuItem>
  );
}
