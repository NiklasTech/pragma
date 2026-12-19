"use client";

import { useEffect } from "react";
import { TerminalWindow } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useAIStore } from "@/shared/stores/ai";
import {
  accountLabel,
  choosableAccounts,
  useCliAccountsStore,
} from "@/shared/stores/ai/cliAccounts";
import { refreshCLIStatuses } from "@/shared/stores/ai/cliRefresh";
import { useSettingsStore } from "@/shared/stores/settings";

import { AGENT_VIEW_LABELS, resolveAgentView } from "../panes/agentView";
import { providerAccentById } from "../panes/providerAccent";
import { ProviderLogo } from "../panes/ProviderLogo";
import { buildSessionMenuCliRows, type SessionMenuCliRow } from "../threads/session-menu";
import { useNewSessionActions } from "../threads/useNewSessionActions";

interface CliQuickStartProps {
  rootPath: string;
  /** The repository whose tab holds the target pane, when it is another. */
  tabRoot?: string;
  targetLeafId?: string;
}

/// One-click entry into a shell and the coding CLIs installed on this machine.
export function CliQuickStart({ rootPath, tabRoot, targetLeafId }: CliQuickStartProps) {
  const manifests = useAIStore((state) => state.cliManifests);
  const statuses = useAIStore((state) => state.cliStatuses);
  const loadCLIManifests = useAIStore((state) => state.loadCLIManifests);
  const actions = useNewSessionActions(rootPath, targetLeafId, tabRoot ?? rootPath);
  const accounts = useCliAccountsStore((state) => state.accounts);
  const accountNames = useSettingsStore((state) => state.ai.cliAccounts.names);
  const preferredView = useSettingsStore((state) => state.agent.view);

  useEffect(() => {
    if (manifests.length === 0) void loadCLIManifests();
  }, [loadCLIManifests, manifests.length]);

  useEffect(() => {
    void refreshCLIStatuses();
  }, []);

  // A CLI with several accounts gets one chip per account.
  const available = buildSessionMenuCliRows(manifests, statuses)
    .filter((row) => !row.disabled && row.items.some((item) => item.action === "terminal"))
    .flatMap((row): (SessionMenuCliRow & { accountDir?: string; account: string | null })[] => {
      const rowAccounts = choosableAccounts(accounts, row.manifestId);
      if (rowAccounts.length === 0) return [{ ...row, account: null }];
      return rowAccounts.map((account) => ({
        ...row,
        accountDir: account.configDir ?? undefined,
        account: accountLabel(account, accountNames),
      }));
    });

  const viewOf = (manifestId: string) => {
    const manifest = manifests.find((item) => item.id === manifestId);
    return manifest ? resolveAgentView(manifest, preferredView) : preferredView;
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <span className="text-ui-xs text-fg-subtle">
        {available.length > 0 ? "Or open a shell or coding CLI" : "Or open a shell"}
      </span>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void actions.startShell()}
        className="gap-1.5 rounded-full px-3 text-fg-muted hover:text-fg-default"
      >
        <TerminalWindow size={13} />
        Shell
      </Button>
      {available.map((row) => (
        <Button
          variant="secondary"
          size="sm"
          key={`${row.manifestId}:${row.accountDir ?? ""}`}
          title={`Opens as ${AGENT_VIEW_LABELS[viewOf(row.manifestId)]}. The default is in Settings › Agents`}
          onClick={() => {
            const manifest = manifests.find((item) => item.id === row.manifestId);
            if (!manifest) return;
            const options = { accountDir: row.accountDir };
            if (viewOf(row.manifestId) === "chat")
              void actions.startConversation(manifest, options);
            else void actions.startTerminal(manifest, options);
          }}
          className="group gap-1.5 rounded-full px-3 text-fg-muted hover:text-fg-default"
        >
          <ProviderLogo
            providerId={row.manifestId}
            name={row.name}
            size={13}
            className={cn(
              providerAccentById(row.manifestId).text,
              "transition-transform group-hover:scale-110",
            )}
          />
          {row.name}
          {row.account && (
            <span className="max-w-32 truncate font-mono text-ui-2xs text-fg-subtle">
              {row.account}
            </span>
          )}
        </Button>
      ))}
    </div>
  );
}
