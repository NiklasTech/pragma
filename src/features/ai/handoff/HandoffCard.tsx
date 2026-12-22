import { useEffect, useRef, useState } from "react";
import { Warning } from "@phosphor-icons/react";
import { toast } from "sonner";

import { AgentMark } from "@/shared/components/ui/agent-mark";
import { Button } from "@/shared/components/ui/button";
import { usePresence } from "@/shared/hooks/usePresence";
import { cn } from "@/shared/lib/utils";
import { useAIStore, type ChatSession, type CLIManifest } from "@/shared/stores/ai";
import {
  accountKey,
  sessionAccountLabel,
  useCliAccountsStore,
} from "@/shared/stores/ai/cliAccounts";
import { useSettingsStore } from "@/shared/stores/settings";

import { quickAgents } from "../quickStart/quickStart";
import { selectAgentState, useAgentStatesStore } from "../state/agentStates";
import { fullestWindow } from "../subscription/nearLimit";
import { selectProviderUsage, useSubscriptionUsageStore } from "../subscription/store";
import { formatPercent, formatResetIn } from "../subscription/summary";
import { useTerminalStatus } from "../terminal/useTerminalStatus";
import { cancelWait, continueWithAccount, waitForReset } from "./actions";
import { HandoffBrief } from "./HandoffBrief";
import { missingServersLabel, useMissingMcpServers } from "./missingServers";
import { markNoticeSeen, noticeKey, openNotice, useLimitNotices } from "./limitNotices";
import { clockTime, otherAccounts, type AccountOption } from "./options";
import { clearLimitHit, useHandoffStore } from "./store";
import { errorText } from "@/shared/lib/errorText";

const SLIDE_MS = 250;
const TICK_MS = 30_000;
const CLAUDE = "anthropic-claude";

type Choice =
  | { kind: "account"; option: AccountOption }
  | { kind: "cli"; manifest: CLIManifest }
  | { kind: "wait"; at: number };

function choiceId(choice: Choice): string {
  if (choice.kind === "wait") return "wait";
  if (choice.kind === "cli") return `cli:${choice.manifest.id}`;
  return `account:${choice.option.account.configDir ?? ""}`;
}

/** Near or at the usage limit, offers to go on with another account or after the reset. */
function HandoffCardFor({
  paneRootPath,
  leafId,
  session,
}: {
  paneRootPath: string;
  leafId: string;
  session: ChatSession;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const accounts = useCliAccountsStore((state) => state.accounts);
  const names = useSettingsStore((state) => state.ai.cliAccounts.names);
  const mode = useSettingsStore((state) => state.agent.limitHandoff);
  const threshold = useSettingsStore((state) => state.agent.limitThreshold);
  const usageByAccount = useSubscriptionUsageStore((state) => state.byProvider);
  const agentState = useAgentStatesStore(selectAgentState(session.id));
  const terminal = useTerminalStatus(session.id);
  const limitHit = useHandoffStore((state) => state.limitHit[session.id]);
  const waitingUntil = useHandoffStore((state) => state.waitingUntil[session.id]);
  const manifests = useAIStore((state) => state.cliManifests);
  const statuses = useAIStore((state) => state.cliStatuses);

  const accountDir = session.cliAccountDir ?? null;
  const usage = selectProviderUsage({ byProvider: usageByAccount }, CLAUDE, accountDir).usage;
  const fullest = fullestWindow(usage, now);
  const key = fullest ? noticeKey(accountKey(CLAUDE, accountDir), fullest) : null;
  const seen = useLimitNotices((state) => (key ? state.seen[key] : undefined));
  const step = openNotice(fullest, threshold, seen);
  const running = terminal.status === "running";
  // The card waits for the turn to end, so it never talks over an agent at work.
  const asking =
    mode !== "off" &&
    running &&
    (step !== null || limitHit !== undefined) &&
    agentState !== "working";
  const open = asking || waitingUntil !== undefined;
  const { mounted, shown } = usePresence(open, SLIDE_MS);

  const options = otherAccounts(
    accounts,
    CLAUDE,
    accountDir,
    (account) =>
      selectProviderUsage({ byProvider: usageByAccount }, CLAUDE, account.configDir).usage,
    names,
    now,
  );
  const missing = useMissingMcpServers(
    session,
    options.map((option) => option.account.configDir),
    asking,
  );
  const otherClis = quickAgents(manifests, statuses).ready.filter(
    (manifest) => manifest.id !== CLAUDE,
  );
  const choices: Choice[] = [
    ...options.map((option): Choice => ({ kind: "account", option })),
    ...otherClis.map((manifest): Choice => ({ kind: "cli", manifest })),
    ...(fullest?.resetsAtMs ? [{ kind: "wait" as const, at: fullest.resetsAtMs }] : []),
  ];
  const [selected, setSelected] = useState<string | null>(null);
  const choice = choices.find((item) => choiceId(item) === selected) ?? choices[0] ?? null;
  const [busy, setBusy] = useState(false);
  const [briefFor, setBriefFor] = useState<CLIManifest | null>(null);

  const dismiss = () => {
    if (key && fullest && step !== null) markNoticeSeen(key, step, fullest);
    clearLimitHit(session.id);
  };

  const settle = () => {
    const states = useAgentStatesStore.getState();
    if (states.entries[session.id]?.state === "needs-you") states.apply(session.id, "idle");
  };

  // What the open card did: null while it is closed, else whether it made the pane call for you.
  const raised = useRef<boolean | null>(null);
  useEffect(() => {
    if (asking && raised.current === null) {
      raised.current = agentState !== "needs-you";
      useAgentStatesStore.getState().apply(session.id, "needs-you");
    } else if (!asking && raised.current !== null) {
      // Writing to the agent instead of answering means going on here.
      if (agentState === "working") dismiss();
      // Answered in another pane of the account, so this one has no question left.
      else if (raised.current) settle();
      raised.current = null;
    }
  });

  if (!mounted) return null;
  const current =
    sessionAccountLabel(accounts, names, CLAUDE, session.cliAccountDir) ?? "this account";

  const go = () => {
    if (!choice) return;
    if (choice.kind === "wait") {
      settle();
      dismiss();
      waitForReset(session, choice.at);
      return;
    }
    if (choice.kind === "cli") {
      setBriefFor(choice.manifest);
      return;
    }
    setBusy(true);
    void continueWithAccount(paneRootPath, leafId, session, choice.option.account.configDir)
      .then(dismiss)
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : errorText(error)),
      )
      .finally(() => setBusy(false));
  };

  const frame = cn(
    "absolute inset-x-3 bottom-3 z-10 mx-auto flex max-w-2xl flex-col overflow-hidden rounded-well bg-bg-sheet font-mono text-ui-xs shadow-[var(--shadow-md)] ring-1 ring-state-needs-you/40 transition-[translate,opacity] duration-(--motion-base) ease-(--motion-ease-out)",
    shown ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
  );

  if (waitingUntil !== undefined) {
    return (
      <section aria-label="Waiting for the usage reset" className={cn(frame, "px-3 py-2.5")}>
        <div className="flex items-center gap-3">
          <span className="text-fg-default">Continues at {clockTime(waitingUntil)}</span>
          <span className="text-fg-subtle">then Pragma tells the agent to go on</span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => cancelWait(session.id)}
          >
            Cancel
          </Button>
        </div>
      </section>
    );
  }

  if (briefFor) {
    return (
      <section aria-label="Hand over to another CLI" className={cn(frame, "gap-3 px-4 py-3.5")}>
        <HandoffBrief
          paneRootPath={paneRootPath}
          leafId={leafId}
          session={session}
          fromName="Claude Code"
          manifest={briefFor}
          onBack={() => setBriefFor(null)}
        />
      </section>
    );
  }

  const headline = limitHit
    ? `Claude Code ${current} reached its usage limit`
    : fullest
      ? `Claude Code ${current} is at ${formatPercent(fullest.usedPercent)} of its ${fullest.label.toLowerCase()}`
      : `Claude Code ${current} is near its usage limit`;
  const reset =
    fullest?.resetsAtMs != null
      ? `resets at ${clockTime(fullest.resetsAtMs)}, ${formatResetIn(fullest.resetsAtMs, now)?.replace("resets in", "in") ?? ""}`
      : null;

  return (
    <section aria-label="Usage limit" className={cn(frame, "gap-3 px-4 py-3.5")}>
      <div className="flex flex-col gap-0.5">
        <span className="font-semibold text-state-needs-you">{headline}</span>
        {reset && <span className="text-fg-subtle">{reset}</span>}
      </div>

      {choices.length > 0 ? (
        <div role="radiogroup" aria-label="Continue with" className="flex flex-col gap-1.5">
          {choices.map((item) => {
            const id = choiceId(item);
            const active = choice !== null && choiceId(choice) === id;
            const lacks =
              item.kind === "account"
                ? missingServersLabel(missing[item.option.account.configDir ?? ""] ?? [])
                : null;
            return (
              <Button
                key={id}
                variant="ghost"
                role="radio"
                aria-checked={active}
                onClick={() => setSelected(id)}
                className={cn(
                  "h-auto justify-start gap-3 px-3 py-2 text-left font-normal ring-1 ring-inset",
                  active
                    ? "bg-accent-subtle ring-state-needs-you/40 hover:bg-accent-subtle"
                    : "ring-border-subtle",
                )}
              >
                {item.kind === "account" ? (
                  <AgentMark agentId={CLAUDE} name="Claude Code" />
                ) : item.kind === "cli" ? (
                  <AgentMark agentId={item.manifest.id} name={item.manifest.name} />
                ) : (
                  <span className="w-4 text-center text-fg-subtle" aria-hidden="true">
                    ··
                  </span>
                )}
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-fg-default">
                    {item.kind === "account"
                      ? `Claude Code · ${item.option.label}`
                      : item.kind === "cli"
                        ? item.manifest.name
                        : "Wait for the reset"}
                  </span>
                  <span className="truncate text-fg-subtle">
                    {item.kind === "account"
                      ? `same conversation, continues where ${current} stopped`
                      : item.kind === "cli"
                        ? "new conversation in this folder, with a brief you can edit first"
                        : `pauses, then sends "continue" at ${clockTime(item.at)}`}
                  </span>
                  {lacks && (
                    <span className="flex items-center gap-1.5 text-status-warning" title={lacks}>
                      <Warning size={12} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{lacks}</span>
                    </span>
                  )}
                </span>
                {item.kind === "account" && item.option.fullest && (
                  <span className="ml-auto shrink-0 text-fg-muted">
                    {formatPercent(item.option.fullest.usedPercent)} used
                  </span>
                )}
              </Button>
            );
          })}
        </div>
      ) : (
        <span className="text-fg-muted">
          No other Claude Code account is signed in. Add one in Settings › Agents.
        </span>
      )}

      <div className="flex items-center gap-2">
        {choice && (
          <Button size="sm" disabled={busy} onClick={go}>
            {choice.kind === "wait"
              ? `Wait until ${clockTime(choice.at)}`
              : choice.kind === "cli"
                ? `Write a brief for ${choice.manifest.name}`
                : `Continue with ${choice.option.label}`}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            settle();
            dismiss();
          }}
        >
          Keep going here
        </Button>
        <span className="ml-auto truncate text-fg-subtle">stays in this pane</span>
      </div>
    </section>
  );
}

/** The handoff card of a pane whose Claude Code session nears or hits its usage limit. */
export function HandoffCard({
  paneRootPath,
  leafId,
  sessionId,
}: {
  paneRootPath: string;
  leafId: string;
  sessionId: string | null;
}) {
  const session = useAIStore((state) =>
    sessionId ? state.chatSessions.find((item) => item.id === sessionId) : undefined,
  );
  if (!session || session.kind !== "terminal" || session.cliProviderId !== CLAUDE) return null;
  return (
    <HandoffCardFor
      key={session.id}
      paneRootPath={paneRootPath}
      leafId={leafId}
      session={session}
    />
  );
}
