import { useEffect } from "react";
import { Database, Spinner } from "@phosphor-icons/react";

import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { Button } from "@/shared/components/ui/button";
import type { DatabaseTab } from "@/shared/stores/editor";

import { useConnectionsStore } from "../connections";
import { useLiveDatabases } from "../live";
import { ConsoleView } from "./ConsoleView";
import { OverviewView } from "./OverviewView";
import { TableView } from "./TableView";

/** An editor tab of the database viewer; connects first when the tab comes back after a restart. */
export function DatabaseTabView({ tab }: { tab: DatabaseTab }) {
  const connection = useConnectionsStore((s) =>
    s.connections.find((item) => item.id === tab.connectionId),
  );
  const database = useLiveDatabases((s) => s.byId[tab.connectionId]);
  const open = useLiveDatabases((s) => s.open);
  const exists = connection !== undefined;

  useEffect(() => {
    if (exists) void open(tab.connectionId);
  }, [exists, open, tab.connectionId]);

  if (!connection) {
    return (
      <PanelEmptyState
        icon={Database}
        title="This database was removed"
        description="Add it again in the Databases view to open it."
        className="h-full bg-bg-root"
      />
    );
  }
  if (!database || database.state === "opening") {
    return (
      <div className="flex h-full items-center justify-center bg-bg-root">
        <Spinner size={18} className="animate-spin text-fg-muted" />
      </div>
    );
  }
  if (database.state === "failed") {
    return (
      <PanelEmptyState
        icon={Database}
        title={`Could not open ${connection.name}`}
        description={database.error ?? undefined}
        className="h-full bg-bg-root"
      >
        <Button variant="outline" size="sm" onClick={() => void open(connection.id)}>
          Try again
        </Button>
      </PanelEmptyState>
    );
  }
  if (tab.view === "console") {
    return <ConsoleView connection={connection} consoleId={tab.target} />;
  }
  if (tab.view === "table") {
    return (
      <TableView
        tabId={tab.id}
        connection={connection}
        schema={tab.schema ?? "main"}
        tableName={tab.target}
      />
    );
  }
  return <OverviewView connection={connection} database={database} />;
}
