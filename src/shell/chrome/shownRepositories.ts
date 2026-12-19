import type { Space } from "@/shared/stores/spaces/model";

/** How many repositories sit in the bar before the rest moves into a menu. */
export const MAX_SHOWN = { narrow: 3, wide: 5 } as const;

export interface BarRepository {
  space: Space;
  /** Position among all open repositories, which its shortcut follows. */
  index: number;
}

/** The repositories in the bar, in opening order, always with the active one, and the rest. */
export function splitRepositories(
  spaces: readonly Space[],
  activeSpaceId: string | null,
  max: number,
): { shown: BarRepository[]; more: BarRepository[] } {
  const all = spaces.map((space, index) => ({ space, index }));
  if (all.length <= max) return { shown: all, more: [] };
  const active = all.findIndex((item) => item.space.id === activeSpaceId);
  const inBar = (index: number) =>
    active >= max ? index < max - 1 || index === active : index < max;
  return {
    shown: all.filter((item) => inBar(item.index)),
    more: all.filter((item) => !inBar(item.index)),
  };
}
