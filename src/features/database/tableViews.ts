import { create } from "zustand";

import type { Filter, SortBy } from "./types";

export const PAGE_SIZE = 200;

export type TableSection = "data" | "structure" | "ddl";

/** What a table tab shows; kept outside the tab so switching tabs loses nothing. */
export interface TableViewState {
  section: TableSection;
  offset: number;
  sort: SortBy[];
  filters: Filter[];
}

const START: TableViewState = { section: "data", offset: 0, sort: [], filters: [] };

interface TableViewsState {
  byTab: Record<string, TableViewState>;
  change: (tabId: string, change: Partial<TableViewState>) => void;
  forget: (tabId: string) => void;
}

export const useTableViews = create<TableViewsState>((set) => ({
  byTab: {},
  change: (tabId, change) =>
    set((state) => ({
      byTab: { ...state.byTab, [tabId]: { ...(state.byTab[tabId] ?? START), ...change } },
    })),
  forget: (tabId) =>
    set((state) => {
      const { [tabId]: _forgotten, ...rest } = state.byTab;
      return { byTab: rest };
    }),
}));

export function useTableView(tabId: string): TableViewState {
  return useTableViews((state) => state.byTab[tabId]) ?? START;
}

/** A click on a header: ascending, then descending, then unsorted again. */
export function nextSort(sort: SortBy[], column: string): SortBy[] {
  const current = sort.find((item) => item.column === column);
  if (!current) return [{ column, descending: false }];
  return current.descending ? [] : [{ column, descending: true }];
}

/** Filters that already say something; one just added has no text yet and must not hide rows. */
export function activeFilters(filters: Filter[]): Filter[] {
  return filters.filter(
    (filter) => filter.value !== "" || (filter.op !== "contains" && filter.op !== "startsWith"),
  );
}
