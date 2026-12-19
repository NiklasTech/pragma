import { useState } from "react";
import { Spinner } from "@phosphor-icons/react";
import { toast } from "sonner";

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
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { errorText } from "@/shared/lib/errorText";

import { databaseApi } from "../api";
import { guessFields, looksLikeHeader, missingColumns, toImport } from "../csvMapping";
import type { CsvPreview, DatabaseTable } from "../types";

const DELIMITERS = [
  { value: ",", label: "Comma" },
  { value: ";", label: "Semicolon" },
  { value: "\t", label: "Tab" },
  { value: "|", label: "Bar" },
];
const SKIP = "skip";
const SAMPLES = 3;

/** Says which fields of a CSV file go into which columns, and imports it. */
export function ImportDialog({
  path,
  first,
  connectionId,
  schema,
  table,
  onClose,
  onImported,
}: {
  path: string;
  /** The preview the dialog opens with. */
  first: CsvPreview;
  connectionId: string;
  schema: string;
  table: DatabaseTable;
  onClose: () => void;
  onImported: () => void;
}) {
  const [preview, setPreview] = useState(first);
  const [hasHeader, setHasHeader] = useState(() => looksLikeHeader(first, table.columns));
  const [emptyAsNull, setEmptyAsNull] = useState(true);
  const [fields, setFields] = useState(() => guessFields(first, table.columns, hasHeader));
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const header = preview.rows[0] ?? [];
  const samples = preview.rows.slice(hasHeader ? 1 : 0, (hasHeader ? 1 : 0) + SAMPLES);
  const width = Math.max(...preview.rows.map((row) => row.length));
  const choices = [
    { value: SKIP, label: "Leave out" },
    ...Array.from({ length: width }, (_, index) => ({
      value: String(index),
      label: (hasHeader && header[index]) || `Field ${index + 1}`,
    })),
  ];
  const missing = missingColumns(table.columns, fields);
  const count = Object.keys(fields).length;

  const changeHeader = (next: boolean) => {
    setHasHeader(next);
    setFields(guessFields(preview, table.columns, next));
  };

  const changeDelimiter = async (delimiter: string) => {
    try {
      const next = await databaseApi.csvPreview(path, delimiter);
      const nextHeader = looksLikeHeader(next, table.columns);
      setPreview(next);
      setHasHeader(nextHeader);
      setFields(guessFields(next, table.columns, nextHeader));
      setError(null);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const changeField = (column: string, value: string) =>
    setFields((current) => {
      const { [column]: _before, ...rest } = current;
      return value === SKIP ? rest : { ...rest, [column]: Number(value) };
    });

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const rows = await databaseApi.importCsv(
        connectionId,
        schema,
        table.name,
        toImport(path, preview, fields, { hasHeader, emptyAsNull }),
      );
      toast.success(`Imported ${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}`);
      onImported();
    } catch (reason) {
      setError(errorText(reason));
      setRunning(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !running && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import into {table.name}</DialogTitle>
          <DialogDescription className="truncate" title={path}>
            {path.split(/[\\/]/).pop()}. Either all rows are imported or none.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-ui-sm">
          <div className="flex items-center gap-2">
            <span className="text-fg-muted">Separator</span>
            <Select
              items={DELIMITERS}
              value={preview.delimiter}
              onValueChange={(value) => value && void changeDelimiter(value)}
            >
              <SelectTrigger size="sm" aria-label="Separator">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DELIMITERS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={hasHeader} onCheckedChange={changeHeader} />
            The first row holds names
          </Label>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={emptyAsNull} onCheckedChange={setEmptyAsNull} />
            Empty fields are NULL
          </Label>
        </div>

        <div className="max-h-72 overflow-y-auto border-y border-border-subtle">
          <table className="w-full table-fixed border-collapse font-mono text-ui-xs">
            <thead>
              <tr className="border-b border-border-subtle text-left text-fg-subtle">
                <th className="w-[34%] py-1.5 pr-3 font-normal">Column</th>
                <th className="w-[30%] py-1.5 pr-3 font-normal">Field of the file</th>
                <th className="py-1.5 font-normal">First values</th>
              </tr>
            </thead>
            <tbody>
              {table.columns
                .filter((column) => !column.generated)
                .map((column) => {
                  const field = fields[column.name];
                  const values =
                    field === undefined ? [] : samples.map((row) => row[field] || "(empty)");
                  return (
                    <tr key={column.name} className="border-b border-border-subtle/60">
                      <td className="truncate py-1 pr-3" title={column.name}>
                        {column.name}{" "}
                        <span className="text-ui-2xs text-fg-subtle lowercase">
                          {column.dataType}
                        </span>
                      </td>
                      <td className="py-1 pr-3">
                        <Select
                          items={choices}
                          value={field === undefined ? SKIP : String(field)}
                          onValueChange={(value) => value && changeField(column.name, value)}
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label={`Field for ${column.name}`}
                            className="w-full"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {choices.map((choice) => (
                              <SelectItem key={choice.value} value={choice.value}>
                                {choice.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="truncate py-1 text-fg-muted" title={values.join(", ")}>
                        {values.join(", ")}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        {missing.length > 0 && (
          <p className="text-ui-xs text-status-warning">
            Without a value the database will refuse: {missing.join(", ")}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="max-h-24 overflow-y-auto text-ui-xs whitespace-pre-wrap text-status-error select-text"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={running} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={running || count === 0} onClick={() => void run()}>
            {running && <Spinner size={13} className="animate-spin" />}
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
