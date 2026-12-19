import { useCallback, useRef } from "react";
import { Lightning, Play, Stop } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/shared/components/ui/resizable";
import { menuShortcut } from "@/shared/components/ui/action-menu";

import { databaseApi } from "../api";
import { useConnectionsStore } from "../connections";
import { useConsoleRun, useConsoleRuns } from "../consoleRuns";
import { ENGINES } from "../engines";
import { useLiveDatabases } from "../live";
import { splitStatements, statementAt } from "../statements";
import type { DatabaseConnection, DatabaseSchema } from "../types";
import { ConsoleResults } from "./ConsoleResults";
import { HistoryPopover } from "./HistoryPopover";
import { SqlEditor, type SqlEditorHandle } from "./SqlEditor";

const NO_SCHEMAS: DatabaseSchema[] = [];

/** A place to write and run SQL against one database. */
export function ConsoleView({
  connection,
  consoleId,
}: {
  connection: DatabaseConnection;
  consoleId: string;
}) {
  const connectionId = connection.id;
  const { engine } = connection.target;
  const handleRef = useRef<SqlEditorHandle | null>(null);
  const initialSql = useConnectionsStore(
    (s) => s.consoles.find((item) => item.id === consoleId)?.sql ?? "",
  );
  const updateConsole = useConnectionsStore((s) => s.updateConsole);
  const schemas = useLiveDatabases((s) => s.byId[connectionId]?.schemas ?? NO_SCHEMAS);
  const run = useConsoleRun(consoleId);
  const start = useConsoleRuns((s) => s.run);

  /** The selected statements, or the one at the cursor. */
  const chosen = useCallback((): string[] => {
    const editor = handleRef.current;
    if (!editor) return [];
    const { from, to } = editor.selection();
    const text = editor.text();
    if (from !== to) return splitStatements(text.slice(from, to), engine).map((item) => item.text);
    const statement = statementAt(splitStatements(text, engine), from);
    return statement ? [statement.text] : [];
  }, [engine]);

  const runChosen = () => void start(connectionId, consoleId, chosen());
  const runAll = () =>
    void start(
      connectionId,
      consoleId,
      splitStatements(handleRef.current?.text() ?? "", engine).map((item) => item.text),
    );
  const explain = () =>
    void start(
      connectionId,
      consoleId,
      chosen().map((statement) => `${ENGINES[engine].explain} ${statement}`),
    );

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg-root">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border-subtle px-2">
        {run.running ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void databaseApi.cancel(connectionId, consoleId)}
          >
            <Stop size={12} weight="fill" />
            Cancel
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={runChosen}
            title={`Run the selection or the statement at the cursor (${menuShortcut(["mod"], "Enter")})`}
          >
            <Play size={12} weight="fill" />
            Run
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={run.running}
          onClick={runAll}
          title={`Run all statements (${menuShortcut(["mod", "shift"], "Enter")})`}
        >
          Run all
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={run.running}
          onClick={explain}
          title="Show how the database would run the statement"
        >
          <Lightning size={13} />
          Explain
        </Button>
        <span className="flex-1" />
        <HistoryPopover
          connectionId={connectionId}
          onPick={(sql) => handleRef.current?.append(sql)}
        />
      </div>
      <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
        <ResizablePanel defaultSize="45%" minSize="15%">
          <SqlEditor
            initialSql={initialSql}
            target={connection.target}
            schemas={schemas}
            onChange={(sql) => updateConsole(consoleId, { sql })}
            onRun={runChosen}
            onRunAll={runAll}
            handleRef={handleRef}
          />
        </ResizablePanel>
        <ResizableHandle className="bg-border-subtle" />
        <ResizablePanel defaultSize="55%" minSize="15%">
          <ConsoleResults connectionId={connectionId} consoleId={consoleId} run={run} />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
