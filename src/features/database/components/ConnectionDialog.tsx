import { useId, useState, type ReactNode } from "react";
import { CheckCircle, Spinner, WarningCircle } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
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
import { errorText } from "@/shared/lib/errorText";

import { databaseApi } from "../api";
import { useConnectionsStore } from "../connections";
import { parseConnectionUrl } from "../connectionUrl";
import { DEFAULT_PORTS, ENGINES } from "../engines";
import type { DatabaseConnection, ServerTarget, TlsMode } from "../types";

/** What the dialog starts with; a connection that is in the list already is edited. */
export interface ConnectionDraft {
  connection: DatabaseConnection & { target: ServerTarget };
  password: string | null;
  isNew: boolean;
}

export function newServer(rootPath: string, engine: ServerTarget["engine"]): ConnectionDraft {
  return {
    isNew: true,
    password: null,
    connection: {
      id: crypto.randomUUID(),
      name: "",
      rootPath,
      target: {
        engine,
        host: "localhost",
        port: DEFAULT_PORTS[engine],
        user: engine === "postgres" ? "postgres" : "root",
        database: "",
        tls: "prefer",
        readOnly: false,
      },
    },
  };
}

const TLS_MODES: { value: TlsMode; label: string }[] = [
  { value: "prefer", label: "When the server can" },
  { value: "require", label: "Always" },
  { value: "verify", label: "Always, and check the certificate" },
  { value: "off", label: "Never" },
];

type Check = { state: "idle" | "running" } | { state: "ok" | "failed"; text: string };

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1 text-ui-xs text-fg-muted">
        {label}
      </Label>
      {children(id)}
    </div>
  );
}

/** Adds or edits a connection to a PostgreSQL, MySQL or MariaDB server. */
export function ConnectionDialog({
  draft,
  onClose,
  onSaved,
}: {
  draft: ConnectionDraft;
  onClose: () => void;
  onSaved: (connectionId: string) => void;
}) {
  const [name, setName] = useState(draft.connection.name);
  const [target, setTarget] = useState(draft.connection.target);
  const [password, setPassword] = useState(draft.password ?? "");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [saving, setSaving] = useState(false);

  const change = (next: Partial<ServerTarget>) => {
    setTarget((current) => ({ ...current, ...next }));
    setCheck({ state: "idle" });
  };

  const changeEngine = (engine: ServerTarget["engine"]) => {
    const { target: start } = newServer("", engine).connection;
    const old = newServer("", target.engine).connection.target;
    // What was typed stays; what was only suggested follows the engine.
    change({
      engine,
      port: target.port === old.port ? start.port : target.port,
      user: target.user === old.user ? start.user : target.user,
    });
  };

  /** An address pasted into the host field fills in everything. */
  const changeHost = (host: string) => {
    const parsed = parseConnectionUrl(host);
    if (!parsed) return change({ host: host.trim() });
    change({ ...parsed.target, readOnly: target.readOnly });
    if (parsed.password !== null) setPassword(parsed.password);
  };

  const connection = {
    ...draft.connection,
    name: name.trim() || target.database || target.host,
    target,
  };
  const isComplete = target.host !== "" && target.user !== "" && target.port > 0;

  const test = async () => {
    setCheck({ state: "running" });
    try {
      // For a new connection there is nothing in the keychain to fall back to.
      const typed = password !== "" || draft.isNew ? password : null;
      const { version } = await databaseApi.test(connection, typed);
      setCheck({ state: "ok", text: `Connected to ${ENGINES[target.engine].label} ${version}` });
    } catch (error) {
      setCheck({ state: "failed", text: errorText(error) });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      if (password !== "") await databaseApi.setPassword(connection.id, password);
      useConnectionsStore.getState().save(connection);
      onSaved(connection.id);
    } catch (error) {
      setCheck({ state: "failed", text: errorText(error) });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{draft.isNew ? "Connect to a server" : "Edit connection"}</DialogTitle>
          <DialogDescription>
            You can paste an address such as postgres://user:password@host/name into the host field.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (isComplete && !saving) void save();
          }}
        >
          <SegmentedControl
            label="Engine"
            value={target.engine}
            onValueChange={changeEngine}
            options={[
              { value: "postgres", label: "PostgreSQL" },
              { value: "mysql", label: "MySQL or MariaDB" },
            ]}
            className="self-start"
          />
          <div className="flex gap-3">
            <Field label="Host" className="flex-1">
              {(id) => (
                <Input
                  id={id}
                  autoFocus
                  value={target.host}
                  onChange={(event) => changeHost(event.target.value)}
                  className="font-mono text-ui-xs"
                />
              )}
            </Field>
            <Field label="Port" className="w-24">
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  value={target.port || ""}
                  onChange={(event) => {
                    const port = Number(event.target.value.replace(/\D/g, ""));
                    change({ port: Math.min(port, 65535) });
                  }}
                  className="font-mono text-ui-xs"
                />
              )}
            </Field>
          </div>
          <div className="flex gap-3">
            <Field label="User" className="flex-1">
              {(id) => (
                <Input
                  id={id}
                  value={target.user}
                  onChange={(event) => change({ user: event.target.value })}
                  className="font-mono text-ui-xs"
                />
              )}
            </Field>
            <Field label="Password" className="flex-1">
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="off"
                  placeholder={draft.isNew ? "" : "unchanged"}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setCheck({ state: "idle" });
                  }}
                  className="font-mono text-ui-xs"
                />
              )}
            </Field>
          </div>
          <div className="flex gap-3">
            <Field label="Database (optional)" className="flex-1">
              {(id) => (
                <Input
                  id={id}
                  value={target.database}
                  onChange={(event) => change({ database: event.target.value.trim() })}
                  className="font-mono text-ui-xs"
                />
              )}
            </Field>
            <Field label="Name (optional)" className="flex-1">
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  placeholder={target.database || target.host}
                  onChange={(event) => setName(event.target.value)}
                  className="text-ui-xs"
                />
              )}
            </Field>
          </div>
          <Field label="Encrypt the connection">
            {(id) => (
              <Select
                items={TLS_MODES}
                value={target.tls}
                onValueChange={(tls) => tls && change({ tls })}
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TLS_MODES.map((mode) => (
                    <SelectItem key={mode.value} value={mode.value}>
                      {mode.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Label className="flex items-center gap-2 text-ui-sm font-normal">
            <Checkbox
              checked={target.readOnly}
              onCheckedChange={(readOnly) => change({ readOnly })}
            />
            Read-only, so statements cannot change data by accident
          </Label>
          <p className="text-ui-xs text-fg-muted">
            The password is kept in the keychain of this computer.
          </p>
          {(check.state === "ok" || check.state === "failed") && (
            <p
              role={check.state === "failed" ? "alert" : "status"}
              className={
                check.state === "ok"
                  ? "flex items-start gap-1.5 text-ui-xs text-status-success"
                  : "flex items-start gap-1.5 text-ui-xs text-status-error"
              }
            >
              {check.state === "ok" ? (
                <CheckCircle size={14} className="mt-px shrink-0" />
              ) : (
                <WarningCircle size={14} className="mt-px shrink-0" />
              )}
              <span className="min-w-0 break-words whitespace-pre-wrap select-text">
                {check.text}
              </span>
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={!isComplete || check.state === "running"}
              onClick={() => void test()}
              className="sm:mr-auto"
            >
              {check.state === "running" && <Spinner size={13} className="animate-spin" />}
              Test connection
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!isComplete || saving}>
              {draft.isNew ? "Connect" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
