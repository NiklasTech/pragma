import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { startLspDidCloseWatcher } from "@/features/editor/lsp/didClose";
import { Layout } from "@/shell/layout/components/Layout";
import { WindowResizeHandles } from "@/shell/chrome/WindowResizeHandles";
import { Toaster } from "@/shared/components/ui/sonner";
import { useAIInit } from "@/shared/hooks/useAIInit";
import { ThemeProvider } from "@/theme";
import { useGlobalShortcuts } from "@/shared/hooks/useGlobalShortcuts";
import { useGuardedShortcutActions, useNativeAppMenu } from "@/shared/hooks/useNativeAppMenu";
import { useMemoryStats } from "@/shared/hooks/useMemoryStats";
import { useOnboarding } from "@/shared/hooks/useOnboarding";
import { Onboarding } from "@/components/onboarding/Onboarding";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { useExternalWindowManager } from "@/shared/stores/sync/useExternalWindowManager";
import { useDisableBrowserBehaviors } from "@/shared/hooks/useDisableBrowserBehaviors";
import { useScopedSelectAll } from "@/shared/hooks/useScopedSelectAll";
import { useWorkspaceRestore } from "@/shared/hooks/useWorkspaceRestore";
import { useWorkspaceWatcher } from "@/shared/hooks/useWorkspaceWatcher";
import { useGitStateSync } from "@/shared/hooks/useGitStateSync";
import { useWorkspaceSettingsSync } from "@/shared/hooks/useWorkspaceSettingsSync";
import { useFolderTrust } from "@/shared/hooks/useFolderTrust";
import { useOpenRepositorySettings } from "@/shared/hooks/useOpenRepositorySettings";
import { useOpenRepositoriesSync } from "@/shared/hooks/useOpenRepositories";
import { useDiagnosticsCleanup } from "@/shared/hooks/useDiagnosticsCleanup";
import { useTerminalShellResolver } from "@/shared/hooks/useTerminalShellResolver";
import { useExtensions } from "@/features/extensions/useExtensions";
import { useAcpBrowserRequests } from "@/features/ai/browser/acpBrowser";
import { useAcpPragmaTools } from "@/features/ai/pragmaTools/useAcpPragmaTools";
import { useAcpApprovalRequests } from "@/features/ai/acp/acpApprovals";
import { useAcpSpawnRequests } from "@/features/ai/children/acpSpawn";
import { useSessionNotifications } from "@/features/ai/notifications/useSessionNotifications";
import { useAgentStateFeed } from "@/features/ai/state/useAgentStateFeed";
import { useCliSessionIds } from "@/features/ai/terminal/useCliSessionIds";
import { useWorkingAgentsReport } from "@/features/ai/state/useWorkingAgentsReport";
import { useActivityTracker } from "@/features/ai/activity/useActivityTracker";
import { useOpenRepositorySessions } from "@/features/ai/sessions/repositorySessions";
import { useSubscriptionUsagePoller } from "@/features/ai/subscription/useSubscriptionUsagePoller";
import { useTaskAutomation } from "@/features/ai/tasks/useTaskAutomation";
import { useProjectAgentsSync } from "@/features/ai/named-agents/useProjectAgentsSync";
import { useSkillsSync } from "@/features/ai/skills/useSkillsSync";
import { useCliSync } from "@/features/ai/cli-sync/useCliSync";
import { GlobalContextMenu } from "./GlobalContextMenu";
import { useAppShortcutActions } from "./useAppShortcutActions";
import { useCommandPaletteCommands } from "./useCommandPaletteCommands";
import { useLspSymbolCommands } from "./useLspSymbolCommands";
import { useGitPaletteCommands } from "./useGitPaletteCommands";
import { useAgentPaletteCommands } from "./useAgentPaletteCommands";
import { useThemePaletteCommand } from "./useThemePaletteCommand";
import { useLiveServerPaletteCommands } from "./useLiveServerPaletteCommands";
import { useRunPaletteCommands } from "./useRunPaletteCommands";
import { useRecentFolderPaletteCommand } from "./useRecentFolderPaletteCommand";
import { useRepositoryPaletteCommands } from "./useRepositoryPaletteCommands";
import { AttentionCard } from "@/features/ai/notifications/AttentionCard";
import { CommandPalette } from "./CommandPalette";
import { OverlayHost } from "./OverlayHost";
import { RenameDialog } from "@/features/editor/components/RenameDialog";
import { CodeActionsDialog } from "@/features/editor/components/CodeActionsDialog";
import { SymbolDialog } from "@/features/editor/components/SymbolDialog";
import { BreakpointEditDialog } from "@/features/debug/components/BreakpointEditDialog";
import { AttachProcessDialog } from "@/features/debug/components/AttachProcessDialog";
import { GitCompareDialog } from "@/features/sidebar/components/GitCompareDialog";
import { FileHistoryDialog } from "@/features/sidebar/components/FileHistoryDialog";
import { CloseRepositoryDialog } from "@/shell/chrome/CloseRepositoryDialog";
import { CloseTabsDialog } from "@/shell/chrome/CloseTabsDialog";
import { UpdateDialog } from "./UpdateDialog";
import { useNativeRunMenu } from "@/features/run-config/useNativeRunMenu";

export default function App() {
  useAIInit();
  useMemoryStats();
  useExternalWindowManager();
  useDisableBrowserBehaviors();
  useScopedSelectAll();
  useWorkspaceRestore();
  useOpenRepositoriesSync();
  useOpenRepositorySessions();
  useWorkspaceWatcher();
  useGitStateSync();
  useWorkspaceSettingsSync();
  useProjectAgentsSync();
  useSkillsSync();
  useFolderTrust();
  useOpenRepositorySettings();
  useCliSync();
  useDiagnosticsCleanup();
  useTerminalShellResolver();
  useExtensions();
  useAcpSpawnRequests();
  useAcpApprovalRequests();
  useAcpBrowserRequests();
  useAcpPragmaTools();
  useSessionNotifications();
  useAgentStateFeed();
  useWorkingAgentsReport();
  useCliSessionIds();
  useActivityTracker();
  useSubscriptionUsagePoller();
  useTaskAutomation();
  const { isLoading: onboardingLoading, isCompleted: onboardingCompleted } = useOnboarding();

  const actions = useGuardedShortcutActions(useAppShortcutActions());

  useGlobalShortcuts(actions);
  useNativeAppMenu(actions);
  useNativeRunMenu();
  useCommandPaletteCommands();
  useLspSymbolCommands();
  useGitPaletteCommands();
  useAgentPaletteCommands();
  useThemePaletteCommand();
  useRunPaletteCommands();
  useLiveServerPaletteCommands();
  useRecentFolderPaletteCommand();
  useRepositoryPaletteCommands();
  useEffect(() => startLspDidCloseWatcher(), []);
  useEffect(() => {
    const unlisten = listen<{ path: string }>("pragma:cli:invalid-path", (event) => {
      toast.error(`Cannot open folder: ${event.payload.path}`);
    });
    return () => {
      unlisten.then(unlistenQuietly).catch(() => {});
    };
  }, []);

  return (
    <ThemeProvider>
      <GlobalContextMenu>
        <WindowResizeHandles />
        <Layout />
        {!onboardingLoading && !onboardingCompleted && <Onboarding />}
        <CommandPalette />
        <OverlayHost />
        <RenameDialog />
        <CodeActionsDialog />
        <SymbolDialog />
        <BreakpointEditDialog />
        <AttachProcessDialog />
        <GitCompareDialog />
        <FileHistoryDialog />
        <UpdateDialog />
        <CloseRepositoryDialog />
        <CloseTabsDialog />
        <AttentionCard />
        <Toaster position="bottom-right" />
      </GlobalContextMenu>
    </ThemeProvider>
  );
}
