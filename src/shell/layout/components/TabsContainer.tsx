import { cn } from "@/shared/lib/utils";
import { handleTabListKeyDown } from "@/shared/lib/tabListKeys";
import type { PanelNode } from "@/shared/layout/tree/types";
import { panelLabel } from "./panels/panelLabels";

interface TabsContainerProps {
  tabs: PanelNode[];
  activeTabId: string | null;
  onSelect: (panelId: string) => void;
  children: React.ReactNode;
}

export function TabsContainer({ tabs, activeTabId, onSelect, children }: TabsContainerProps) {
  const showTabs = tabs.length > 1;
  return (
    <div className="flex h-full w-full flex-col">
      {showTabs && (
        <div
          role="tablist"
          aria-label="Panels"
          onKeyDown={handleTabListKeyDown}
          className="flex h-tab shrink-0 items-center gap-1 overflow-x-auto px-2"
        >
          {tabs.map((tab) => {
            const isActive = activeTabId === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                data-active={isActive}
                onClick={() => onSelect(tab.id)}
                className={cn("pragma-pill-tab", isActive && "data-active=true")}
              >
                {panelLabel(tab.kind)}
              </button>
            );
          })}
        </div>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
