import type { ReactNode } from "react";
import { Key } from "@phosphor-icons/react";

import type { DatabaseTable, TableDetails } from "../types";

function Section({
  title,
  heads,
  children,
}: {
  title: string;
  heads: string[];
  children: ReactNode;
}) {
  return (
    <section className="mb-6">
      <h3 className="mb-1.5 text-ui-sm font-semibold">{title}</h3>
      <table className="w-full max-w-4xl border-collapse font-mono text-ui-xs">
        <thead>
          <tr className="border-b border-border-subtle text-left text-fg-subtle">
            {heads.map((head) => (
              <th key={head} className="py-1.5 pr-4 font-normal">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </section>
  );
}

const ROW = "border-b border-border-subtle/60 align-top [&>td]:py-1.5 [&>td]:pr-4";

/** Columns, indexes and foreign keys of a table. */
export function StructureView({
  table,
  details,
  schema,
  onOpenTable,
}: {
  table: DatabaseTable;
  details: TableDetails;
  schema: string;
  onOpenTable: (schema: string, table: string) => ReactNode;
}) {
  return (
    <div className="h-full overflow-auto p-4 select-text">
      <Section title="Columns" heads={["Name", "Type", "Null", "Default"]}>
        {table.columns.map((column) => (
          <tr key={column.name} className={ROW}>
            <td>
              <span className="inline-flex items-center gap-1.5">
                {column.primaryKey !== null && (
                  <Key
                    size={12}
                    weight="fill"
                    aria-label="Primary key"
                    className="text-status-warning"
                  />
                )}
                {column.name}
              </span>
            </td>
            <td className="text-fg-muted lowercase">
              {column.dataType || "any"}
              {column.generated && ", generated"}
            </td>
            <td className="text-fg-muted">{column.nullable ? "yes" : "no"}</td>
            <td className="text-fg-muted">{column.defaultValue ?? ""}</td>
          </tr>
        ))}
      </Section>

      {details.foreignKeys.length > 0 && (
        <Section title="Foreign keys" heads={["Columns", "Points to", "On update", "On delete"]}>
          {details.foreignKeys.map((key) => (
            <tr
              key={`${key.columns.join()}:${key.targetSchema}.${key.targetTable}`}
              className={ROW}
            >
              <td>{key.columns.join(", ")}</td>
              <td>
                {onOpenTable(key.targetSchema || schema, key.targetTable)}
                {key.targetColumns.length > 0 && ` (${key.targetColumns.join(", ")})`}
              </td>
              <td className="text-fg-muted lowercase">{key.onUpdate}</td>
              <td className="text-fg-muted lowercase">{key.onDelete}</td>
            </tr>
          ))}
        </Section>
      )}

      {details.indexes.length > 0 && (
        <Section title="Indexes" heads={["Name", "Columns", "Unique"]}>
          {details.indexes.map((index) => (
            <tr key={index.name} className={ROW}>
              <td>{index.name}</td>
              <td>{index.columns.join(", ")}</td>
              <td className="text-fg-muted">{index.unique ? "yes" : "no"}</td>
            </tr>
          ))}
        </Section>
      )}
    </div>
  );
}
