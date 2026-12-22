import { PushPin, PushPinSlash } from "@phosphor-icons/react";

import { IconButton } from "@/shared/components/ui/icon-button";
import { useLayoutStore } from "@/shared/layout/store";

import { primarySidebarViews, secondarySidebarViews } from "./sidebarViews";

/// The name of the open view and the pin, at the top of the sidebar or drawer; the rail switches views.
export function ViewHeader() {
  const tab = useLayoutStore((s) => s.sidebar.tab);
  const pinned = useLayoutStore((s) => s.sidebar.pinned);
  const setSidebarPinned = useLayoutStore((s) => s.setSidebarPinned);
  const view = [...primarySidebarViews, ...secondarySidebarViews].find((item) => item.id === tab);

  return (
    <div className="flex h-9 shrink-0 items-center gap-2 pt-1 pr-1.5 pl-3">
      <h2 className="min-w-0 flex-1 truncate font-mono text-ui-xs font-semibold text-fg-default">
        {view?.label}
      </h2>
      <IconButton
        icon={pinned ? PushPinSlash : PushPin}
        label={pinned ? "Unpin sidebar" : "Pin sidebar beside the workspace"}
        size="sm"
        onClick={() => setSidebarPinned(!pinned)}
      />
    </div>
  );
}
