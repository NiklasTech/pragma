interface SectionLabelProps {
  title: string;
  count?: number;
  /** Controls at the right end, before the count. */
  children?: React.ReactNode;
}

/** The heading of a group of rows in a side panel. */
export function SectionLabel({ title, count, children }: SectionLabelProps) {
  return (
    <div className="flex items-center gap-1 px-1">
      <span className="section-label mr-auto">{title}</span>
      {children}
      {count !== undefined && (
        <span className="font-mono text-ui-2xs text-fg-subtle tabular-nums">{count}</span>
      )}
    </div>
  );
}
