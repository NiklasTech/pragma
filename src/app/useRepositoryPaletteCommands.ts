import { useMemo } from "react";
import { useFileExplorer } from "@/features/sidebar/hooks/useFileExplorer";
import { useCloseRepository } from "@/shell/workspace/useOpenRepositories";
import { folderLabel, useFolderStates } from "@/shared/stores/folderStates";
import { useCommandPaletteStore, type CommandPaletteItem } from "@/shared/stores/commandPalette";
import { useOverlayStore } from "@/shared/stores/overlays";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { openAllRunning } from "@/shell/chrome/openAllRunning";
import { useRegisterPaletteCommands } from "./useRegisterPaletteCommands";

function repositoryItems(paths: string[]) {
  const { states } = useFolderStates.getState();
  return paths.map((path) => {
    const { name, detail } = folderLabel(path, states[path], paths);
    return { id: path, label: detail ? `${name} (${detail})` : name, detail: path };
  });
}

export function useRepositoryPaletteCommands(): void {
  const { selectRoot } = useFileExplorer();
  const closeRepository = useCloseRepository();

  const commands = useMemo<CommandPaletteItem[]>(
    () => [
      {
        id: "file.addRepository",
        label: "File: Add Repository...",
        category: "file",
        keywords: ["repository", "folder", "workspace", "project", "open", "add"],
        action: () => void selectRoot(),
      },
      {
        id: "file.switchRepository",
        label: "File: Switch Repository...",
        category: "file",
        keywords: ["repository", "folder", "workspace", "project", "switch", "activate"],
        action: () => {
          const { paths, activePath } = useOpenRepositoriesStore.getState();
          useCommandPaletteStore.getState().openPicker({
            placeholder: "Switch to repository...",
            emptyText: "No open repositories.",
            items: repositoryItems(paths),
            initialItemId: activePath ?? undefined,
            onSelect: (item) => void selectRoot(item.id),
          });
        },
      },
      {
        id: "view.allRunningAgents",
        label: "View: Show All Running Agents",
        category: "view",
        keywords: ["agents", "terminals", "repositories", "overview", "running"],
        action: openAllRunning,
      },
      {
        id: "view.layouts",
        label: "View: Build or Edit Layouts",
        category: "view",
        keywords: ["layout", "template", "panes", "terminals", "agents", "arrange"],
        action: () => useOverlayStore.getState().open("layouts"),
      },
      {
        id: "file.closeRepository",
        label: "File: Close Repository...",
        category: "file",
        keywords: ["repository", "folder", "workspace", "project", "close", "remove"],
        action: () => {
          const { paths, activePath } = useOpenRepositoriesStore.getState();
          useCommandPaletteStore.getState().openPicker({
            placeholder: "Close repository...",
            emptyText: "No open repositories.",
            items: repositoryItems(paths),
            initialItemId: activePath ?? undefined,
            onSelect: (item) => void closeRepository(item.id),
          });
        },
      },
    ],
    [closeRepository, selectRoot],
  );

  useRegisterPaletteCommands(commands);
}
