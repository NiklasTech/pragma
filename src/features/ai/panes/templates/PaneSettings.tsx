import type { ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Columns, FolderOpen, Rows, Trash } from "@phosphor-icons/react";
import { toast } from "sonner";

import { isPathInside, normalizePath } from "@/features/ai/named-agents/folders";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import type { CLIManifest } from "@/shared/stores/ai";
import {
  accountLabel,
  choosableAccounts,
  useCliAccountsStore,
} from "@/shared/stores/ai/cliAccounts";
import { useSettingsStore } from "@/shared/stores/settings";

import type { CliPane, PresetPane } from "../layoutPresets";
import { START_NAMES, PaneIcon } from "./paneLook";

const OWN_REPOSITORY = "own";
const DEFAULT_ACCOUNT = "default";
const REPEATS = [2, 3, 4];

function kindOf(pane: PresetPane): string {
  return pane.start === "cli" ? `cli:${pane.cliProviderId}` : pane.start;
}

/** A pane of another kind that keeps what both kinds have: name and repository. */
export function paneOfKind(kind: string, from: PresetPane): PresetPane {
  const rootPath = "rootPath" in from && from.rootPath ? { rootPath: from.rootPath } : {};
  const name = "name" in from && from.name ? { name: from.name } : {};
  if (kind.startsWith("cli:")) {
    return { type: "pane", start: "cli", cliProviderId: kind.slice(4), ...name, ...rootPath };
  }
  switch (kind) {
    case "shell":
      return { type: "pane", start: "shell", ...name, ...rootPath };
    case "live":
    case "preview":
      return { type: "pane", start: kind, path: "", ...rootPath };
    case "browser":
      return { type: "pane", start: "browser", url: "http://localhost:3000" };
    default:
      return { type: "pane", start: "empty" };
  }
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Label className="flex flex-col items-stretch gap-1 text-ui-xs font-normal text-fg-muted">
      {label}
      {children}
    </Label>
  );
}

function CliFields({
  pane,
  manifest,
  forProject,
  onChange,
}: {
  pane: CliPane;
  manifest: CLIManifest | undefined;
  forProject: boolean;
  onChange: (pane: PresetPane) => void;
}) {
  const accounts = useCliAccountsStore((state) => state.accounts);
  const names = useSettingsStore((state) => state.ai.cliAccounts.names);
  const choices = choosableAccounts(accounts, pane.cliProviderId);
  const value = pane.cliAccountDir ?? DEFAULT_ACCOUNT;
  const chosen = choices.find((account) => (account.configDir ?? DEFAULT_ACCOUNT) === value);

  return (
    <>
      {manifest?.uses_acp && manifest.offers_terminal && (
        <SegmentedControl
          label="View"
          value={pane.view ?? "terminal"}
          onValueChange={(view) =>
            onChange({ ...pane, view: view === "chat" ? "chat" : undefined })
          }
          options={[
            { value: "terminal", label: "Terminal" },
            { value: "chat", label: "Pragma chat" },
          ]}
        />
      )}
      {choices.length > 0 && !forProject && (
        <Field label="Account">
          <Select
            value={value}
            onValueChange={(next) =>
              onChange({
                ...pane,
                cliAccountDir: next && next !== DEFAULT_ACCOUNT ? next : undefined,
              })
            }
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue>{chosen ? accountLabel(chosen, names) : "Default"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {choices.map((account) => (
                <SelectItem
                  key={account.configDir ?? DEFAULT_ACCOUNT}
                  value={account.configDir ?? DEFAULT_ACCOUNT}
                >
                  {accountLabel(account, names)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    </>
  );
}

interface PaneSettingsProps {
  pane: PresetPane;
  manifests: readonly CLIManifest[];
  /** CLIs installed on this machine, offered first. */
  installed: ReadonlySet<string>;
  rootPath: string;
  openRoots: readonly string[];
  forProject: boolean;
  /** Panes that can stand in this one's place, itself included. */
  room: number;
  removable: boolean;
  onChange: (pane: PresetPane) => void;
  onSplit: (direction: "horizontal" | "vertical") => void;
  onRepeat: (count: number) => void;
  onRemove: () => void;
}

/** What the selected pane starts and where. */
export function PaneSettings({
  pane,
  manifests,
  installed,
  rootPath,
  openRoots,
  forProject,
  room,
  removable,
  onChange,
  onSplit,
  onRepeat,
  onRemove,
}: PaneSettingsProps) {
  const manifest =
    pane.start === "cli" ? manifests.find((item) => item.id === pane.cliProviderId) : undefined;
  const clis = manifests.filter((item) => installed.has(item.id) || item.id === manifest?.id);
  const home = "rootPath" in pane && pane.rootPath ? pane.rootPath : rootPath;
  const otherRoots = openRoots.filter((path) => path !== rootPath);
  const roots = home === rootPath || otherRoots.includes(home) ? otherRoots : [...otherRoots, home];

  const browse = async (directory: boolean) => {
    const picked = await open({ multiple: false, directory, defaultPath: home });
    if (typeof picked !== "string" || (pane.start !== "live" && pane.start !== "preview")) return;
    if (!isPathInside(home, picked)) {
      toast.error(`Choose something inside ${getWorkspaceName(home)}.`);
      return;
    }
    const path = normalizePath(picked).slice(normalizePath(home).length).replace(/^\//, "");
    onChange({ ...pane, path });
  };

  return (
    <div className="flex flex-col gap-3">
      <Field label="This pane starts">
        <Select
          value={kindOf(pane)}
          onValueChange={(kind) => kind && onChange(paneOfKind(kind, pane))}
        >
          <SelectTrigger size="sm" className="w-full">
            <SelectValue>
              <span className="flex items-center gap-2">
                <PaneIcon pane={pane} manifests={manifests} />
                {pane.start === "cli"
                  ? (manifest?.name ?? pane.cliProviderId)
                  : START_NAMES[pane.start]}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="shell">{START_NAMES.shell}</SelectItem>
            {clis.map((item) => (
              <SelectItem key={item.id} value={`cli:${item.id}`}>
                {item.name}
              </SelectItem>
            ))}
            <SelectItem value="live">{START_NAMES.live}</SelectItem>
            <SelectItem value="preview">{START_NAMES.preview}</SelectItem>
            <SelectItem value="browser">{START_NAMES.browser}</SelectItem>
            <SelectItem value="empty">{START_NAMES.empty}</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      {pane.start === "cli" && (
        <CliFields pane={pane} manifest={manifest} forProject={forProject} onChange={onChange} />
      )}
      {pane.start === "shell" && (
        <Field label="Command, run when the layout opens">
          <Input
            value={pane.command ?? ""}
            onChange={(event) => onChange({ ...pane, command: event.target.value || undefined })}
            placeholder="npm run dev"
            spellCheck={false}
            className="h-8 font-mono text-ui-xs"
          />
        </Field>
      )}
      {(pane.start === "live" || pane.start === "preview") && (
        <Field label={pane.start === "live" ? "Page or folder" : "Markdown or HTML file"}>
          <span className="flex items-center gap-1">
            <Input
              value={pane.path}
              onChange={(event) => onChange({ ...pane, path: event.target.value })}
              placeholder={pane.start === "live" ? "The project folder" : "README.md"}
              spellCheck={false}
              className="h-8 min-w-0 flex-1 font-mono text-ui-xs"
            />
            <IconButton
              icon={FolderOpen}
              label={pane.start === "live" ? "Choose a page" : "Choose a file"}
              onClick={() => void browse(false)}
            />
          </span>
        </Field>
      )}
      {pane.start === "browser" && (
        <Field label="Address">
          <Input
            value={pane.url}
            onChange={(event) => onChange({ ...pane, url: event.target.value })}
            spellCheck={false}
            className="h-8 font-mono text-ui-xs"
          />
        </Field>
      )}
      {(pane.start === "shell" || pane.start === "cli") && (
        <Field label="Name (optional)">
          <Input
            value={pane.name ?? ""}
            onChange={(event) => onChange({ ...pane, name: event.target.value || undefined })}
            placeholder={pane.start === "shell" ? "Dev server" : "Reviewer"}
            className="h-8 text-ui-xs"
          />
        </Field>
      )}
      {pane.start !== "empty" && pane.start !== "browser" && roots.length > 0 && !forProject && (
        <Field label="Repository">
          <Select
            value={home === rootPath ? OWN_REPOSITORY : home}
            onValueChange={(next) =>
              onChange({ ...pane, rootPath: next && next !== OWN_REPOSITORY ? next : undefined })
            }
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue>
                {home === rootPath ? "The one the layout opens in" : getWorkspaceName(home)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={OWN_REPOSITORY}>The one the layout opens in</SelectItem>
              {roots.map((path) => (
                <SelectItem key={path} value={path} title={path}>
                  {getWorkspaceName(path)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-3">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={room < 2}
            onClick={() => onSplit("horizontal")}
          >
            <Columns size={14} />
            Add right
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={room < 2}
            onClick={() => onSplit("vertical")}
          >
            <Rows size={14} />
            Add below
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="flex-1 text-ui-xs text-fg-muted">Make it several</span>
          {REPEATS.map((count) => (
            <Button
              key={count}
              variant="outline"
              size="sm"
              disabled={count > room}
              aria-label={`Make it ${count} panes`}
              className="px-2.5 tabular-nums"
              onClick={() => onRepeat(count)}
            >
              {count}
            </Button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={!removable}
          onClick={onRemove}
          className="justify-start text-fg-muted hover:text-status-error"
        >
          <Trash size={14} />
          Remove this pane
        </Button>
      </div>
    </div>
  );
}
