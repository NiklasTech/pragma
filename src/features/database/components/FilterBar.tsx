import { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";

import type { Filter, FilterOp } from "../types";

const OPERATORS: { value: FilterOp; label: string }[] = [
  { value: "equals", label: "is" },
  { value: "notEquals", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "startsWith", label: "starts with" },
  { value: "greater", label: ">" },
  { value: "greaterOrEqual", label: ">=" },
  { value: "less", label: "<" },
  { value: "lessOrEqual", label: "<=" },
  { value: "isNull", label: "is NULL" },
  { value: "isNotNull", label: "is not NULL" },
];

const needsValue = (op: FilterOp) => op !== "isNull" && op !== "isNotNull";

function FilterRow({
  filter,
  columns,
  onChange,
  onRemove,
}: {
  filter: Filter;
  columns: string[];
  onChange: (filter: Filter) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState(filter.value);
  const commit = () => {
    if (draft !== filter.value) onChange({ ...filter, value: draft });
  };
  return (
    <div className="flex items-center gap-1">
      <Select
        value={filter.column}
        onValueChange={(column) => column && onChange({ ...filter, value: draft, column })}
      >
        <SelectTrigger size="sm" aria-label="Column" className="max-w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {columns.map((column) => (
            <SelectItem key={column} value={column}>
              {column}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        items={OPERATORS}
        value={filter.op}
        onValueChange={(op) => op && onChange({ ...filter, value: draft, op })}
      >
        <SelectTrigger size="sm" aria-label="Condition">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPERATORS.map((operator) => (
            <SelectItem key={operator.value} value={operator.value}>
              {operator.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {needsValue(filter.op) && (
        <Input
          aria-label="Value"
          placeholder="value, then Enter"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && commit()}
          onBlur={commit}
          className="h-6.5 w-48 font-mono text-ui-xs"
        />
      )}
      <IconButton icon={X} label="Remove filter" size="sm" onClick={onRemove} />
    </div>
  );
}

/** The conditions a table is filtered by; all of them must hold. */
export function FilterBar({
  filters,
  columns,
  onChange,
}: {
  filters: Filter[];
  columns: string[];
  onChange: (filters: Filter[]) => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-subtle bg-bg-ground px-2 py-1.5">
      {filters.map((filter, index) => (
        <FilterRow
          key={`${index}:${filter.column}:${filter.value}`}
          filter={filter}
          columns={columns}
          onChange={(next) =>
            onChange(filters.map((item, position) => (position === index ? next : item)))
          }
          onRemove={() => onChange(filters.filter((_, position) => position !== index))}
        />
      ))}
      <Button
        variant="ghost"
        size="sm"
        disabled={columns.length === 0}
        onClick={() => onChange([...filters, { column: columns[0], op: "contains", value: "" }])}
      >
        <Plus size={12} />
        Add filter
      </Button>
      {filters.length > 0 && (
        <Button variant="ghost" size="sm" onClick={() => onChange([])}>
          Clear
        </Button>
      )}
    </div>
  );
}
