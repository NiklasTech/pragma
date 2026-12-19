import { Database, Table, Terminal } from "@phosphor-icons/react";

import type { DatabaseTab } from "@/shared/stores/editor";

const ICONS = { overview: Database, table: Table, console: Terminal } as const;

export function DatabaseTabIcon({ view }: { view: DatabaseTab["view"] }) {
  const Icon = ICONS[view];
  return <Icon size={14} className="shrink-0 text-status-info" />;
}
