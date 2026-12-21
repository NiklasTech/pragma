import { useEffect, useMemo, useState } from "react";
import { HardDrives, Plus } from "@phosphor-icons/react";
import { toast } from "sonner";

import { parseBrowserUrl } from "@/features/ai/browser/url";
import { startRunConfig } from "@/features/run-config/runTasks";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/checkbox";
import { Input } from "@/shared/components/ui/input";
import { StatusDot } from "@/shared/components/ui/status-dot";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import { useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { useTerminalStore } from "@/shared/stores/terminal";
import { useLayoutStore } from "@/shared/layout/store";

import { findPageAddress } from "../address";
import { commandKey, findServerCommands, firstPick, typedCommand, withChoice } from "../commands";
import { processesOf, useProjectServers, type ServerTarget } from "../store";

interface ProjectServerStartProps {
  target: ServerTarget;
  rootPath: string;
  onOpen: (url: string) => void;
  /** Shows the page as it is; only for a page. */
  onPlain?: () => void;
}

const NONE: RunConfig[] = [];

function showOutput(processId: string): void {
  const session = useTerminalStore.getState().sessions.find((item) => item.processId === processId);
  const layout = useLayoutStore.getState();
  if (layout.terminal.mode === "hidden") layout.setTerminalMode("docked-bottom");
  if (session?.panelId) {
    useTerminalStore.getState().setActiveSession(session.panelId, session.id);
  }
}

/** Closes the terminal of an ended run, so starting again does not pile up tabs. */
function clearEnded(processId: string): void {
  const { sessions, killSession } = useTerminalStore.getState();
  const session = sessions.find((item) => item.processId === processId);
  if (session) void killSession(session.id);
  useRunConfigStore.getState().removeProcess(processId);
}

/** Where a command runs, relative to the project. */
function place(config: RunConfig, rootPath: string): string {
  const cwd = config.cwd ?? rootPath;
  return cwd.startsWith(`${rootPath}/`) ? cwd.slice(rootPath.length + 1) : getWorkspaceName(cwd);
}

/** Chooses what starts for this folder: found commands, changed ones and typed ones. */
function CommandPicker({
  target,
  rootPath,
  choice,
  onStart,
}: {
  target: ServerTarget;
  rootPath: string;
  choice: RunConfig[];
  onStart: (configs: RunConfig[]) => void;
}) {
  const [found, setFound] = useState<RunConfig[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [changed, setChanged] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let current = true;
    void findServerCommands(rootPath, target.folder).then((commands) => {
      if (!current) return;
      const all = withChoice(commands, choice);
      setFound(all);
      setPicked(firstPick(all, choice, target.folder));
    });
    return () => {
      current = false;
    };
  }, [rootPath, target.folder, choice]);

  if (!found) {
    return (
      <p role="status" className="text-ui-xs text-fg-muted">
        Looking for start commands…
      </p>
    );
  }

  const servers = found.filter(
    (config) => config.kind !== "task" || picked.has(commandKey(config)),
  );
  const shown = showAll ? found : servers;
  const toggle = (key: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(key);
    else next.delete(key);
    setPicked(next);
  };
  const chosen = [
    ...found
      .filter((config) => picked.has(commandKey(config)))
      .map((config) => ({
        ...config,
        command: (changed[commandKey(config)] ?? config.command).trim(),
      })),
    ...(typed.trim() ? [typedCommand(typed, target.folder)] : []),
  ].filter((config) => config.command);

  return (
    <form
      className="flex w-full flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen.length > 0) onStart(chosen);
      }}
    >
      {shown.length > 0 && (
        <ul className="flex flex-col gap-1">
          {shown.map((config) => {
            const key = commandKey(config);
            const on = picked.has(key);
            return (
              <li key={key} className="flex min-h-8 items-center gap-2.5">
                <Checkbox
                  checked={on}
                  onCheckedChange={(next) => toggle(key, next)}
                  aria-label={`Start ${config.name}`}
                />
                {on ? (
                  <Input
                    value={changed[key] ?? config.command}
                    onChange={(event) => setChanged({ ...changed, [key]: event.target.value })}
                    aria-label={`Command of ${config.name}`}
                    spellCheck={false}
                    className="h-7 min-w-0 flex-1 font-mono text-ui-xs"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate font-mono text-ui-xs text-fg-muted">
                    {config.command}
                  </span>
                )}
                <span
                  className="max-w-36 shrink-0 truncate text-ui-2xs text-fg-subtle"
                  title={config.cwd}
                >
                  {place(config, rootPath)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center gap-2.5">
        <Plus size={14} aria-hidden="true" className="mx-px shrink-0 text-fg-subtle" />
        <Input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder={shown.length > 0 ? "Another command" : "The command that starts it"}
          aria-label="Another command"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 font-mono text-ui-xs"
        />
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={chosen.length === 0}>
          {chosen.length > 1 ? `Start ${chosen.length} commands` : "Start"}
        </Button>
        {found.length > servers.length && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Only servers" : `All commands (${found.length})`}
          </Button>
        )}
      </div>
    </form>
  );
}

/** Starts the project's own servers and opens the page once one of them shows it. */
export function ProjectServerStart({ target, rootPath, onOpen, onPlain }: ProjectServerStartProps) {
  const choice = useProjectServers((state) => state.choices[target.folder] ?? NONE);
  const all = useRunConfigStore((state) => state.processes);
  const processes = useMemo(() => processesOf(all, choice, rootPath), [all, choice, rootPath]);
  const [changing, setChanging] = useState(false);
  const [address, setAddress] = useState("");
  const running = processes.some((process) => process.status === "running");
  const failed = processes.filter((process) => process.status === "failed");

  useEffect(() => {
    if (!running || changing) return;
    const gone = new AbortController();
    const current = () => processesOf(useRunConfigStore.getState().processes, choice, rootPath);
    void findPageAddress(current, gone.signal).then((url) => url && onOpen(url));
    return () => gone.abort();
  }, [running, changing, choice, rootPath, onOpen]);

  const start = async (configs: RunConfig[]) => {
    useProjectServers.getState().choose(target.folder, configs);
    setChanging(false);
    for (const config of configs) {
      const { processes: now } = useRunConfigStore.getState();
      const own = processesOf(now, [config], rootPath)[0];
      if (own?.status === "running") continue;
      if (own) clearEnded(own.id);
      await startRunConfig(config, rootPath);
    }
  };

  const picking = changing || choice.length === 0;

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto px-6 pt-11 pb-6">
      <div className="m-auto flex w-full max-w-[460px] flex-col gap-4">
        <div className="flex items-start gap-3">
          <HardDrives size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-fg-muted" />
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-ui-md font-medium text-fg-default">
              {target.page ? "This page needs the project's own server" : "Start the project"}
            </h3>
            <p className="text-ui-xs text-fg-muted">
              {target.page
                ? "The browser cannot show its sources as they are. Choose what starts it; Pragma opens the page when the server is ready."
                : "Choose what to start. Pragma opens the page when a server is ready."}
            </p>
          </div>
        </div>

        {picking ? (
          <CommandPicker
            target={target}
            rootPath={rootPath}
            choice={choice}
            onStart={(configs) => void start(configs)}
          />
        ) : (
          <>
            <ul className="flex flex-col gap-1.5">
              {choice.map((config) => {
                const process = processesOf(processes, [config], rootPath)[0];
                return (
                  <li key={commandKey(config)} className="flex min-h-6 items-center gap-2.5">
                    <StatusDot state={process?.status === "running" ? "working" : "idle"} />
                    <span className="min-w-0 flex-1 truncate font-mono text-ui-xs text-fg-default">
                      {config.command}
                    </span>
                    {process?.startedAt !== undefined ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => showOutput(process.id)}
                        className="shrink-0 text-fg-muted"
                      >
                        {process.status === "failed"
                          ? `Ended with ${process.exitCode ?? "an error"}, show output`
                          : "Show output"}
                      </Button>
                    ) : (
                      <span className="max-w-36 shrink-0 truncate text-ui-2xs text-fg-subtle">
                        {place(config, rootPath)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {failed
              .filter((process) => process.startedAt === undefined)
              .map((process) => (
                <p key={process.id} className="text-ui-xs text-status-error">
                  {process.output[process.output.length - 1]}
                </p>
              ))}
            {running ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const parsed = parseBrowserUrl(address);
                  if (parsed.ok) onOpen(parsed.url);
                  else toast.error(parsed.error);
                }}
              >
                <p role="status" className="text-ui-xs text-fg-muted">
                  Waiting for the address the server prints. If it prints none, enter it here:
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    placeholder="http://localhost:…"
                    aria-label="Address of the server"
                    spellCheck={false}
                    className="h-7 min-w-0 flex-1 font-mono text-ui-xs"
                  />
                  <Button type="submit" variant="outline" size="sm" disabled={!address.trim()}>
                    Open
                  </Button>
                </div>
              </form>
            ) : null}
            <div className="flex items-center gap-2">
              {(!running || failed.length > 0) && (
                <Button size="sm" onClick={() => void start(choice)}>
                  {failed.length > 0 ? "Start again" : "Start"}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>
                Change commands
              </Button>
            </div>
          </>
        )}

        {onPlain && (
          <Button
            variant="link"
            size="sm"
            onClick={onPlain}
            className="h-auto self-start p-0 text-ui-xs text-fg-muted"
          >
            Show the page as it is
          </Button>
        )}
      </div>
    </div>
  );
}
