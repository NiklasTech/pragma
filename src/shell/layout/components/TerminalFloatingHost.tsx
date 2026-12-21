import { Suspense, lazy, useCallback } from "react";
import { Terminal as TerminalIcon } from "@phosphor-icons/react";
import { openFloatingWebview } from "@/shared/lib/openFloatingWebview";
import { useLayoutStore } from "@/shared/layout/store";
import { FloatingWindow } from "./FloatingWindow";
import { createFloating, createPanel } from "@/shared/layout/tree/operations";

const Terminal = lazy(() =>
  import("@/features/terminal/components").then((m) => ({ default: m.Terminal })),
);

export function TerminalFloatingHost() {
  const terminal = useLayoutStore((s) => s.terminal);
  const setTerminalMode = useLayoutStore((s) => s.setTerminalMode);
  const setTerminalFloating = useLayoutStore((s) => s.setTerminalFloating);

  const handleMove = useCallback(
    (x: number, y: number) => {
      setTerminalFloating({ x, y });
    },
    [setTerminalFloating],
  );

  const handleResize = useCallback(
    (width: number, height: number) => {
      setTerminalFloating({ width, height });
    },
    [setTerminalFloating],
  );

  const handleExternalize = useCallback(async () => {
    const panel = createPanel("terminal");
    const node = createFloating(panel, {
      x: Math.round(terminal.floating.x),
      y: Math.round(terminal.floating.y),
      width: Math.round(terminal.floating.width),
      height: Math.round(terminal.floating.height),
    });

    try {
      const label = await openFloatingWebview({
        nodeId: node.id,
        title: "Terminal",
        width: node.width,
        height: node.height,
      });
      useLayoutStore.setState((s) => ({
        floating: [...s.floating, { ...node, external: label }],
      }));
      setTerminalMode("hidden");
    } catch {
      // ignored
    }
  }, [terminal.floating, setTerminalMode]);

  if (terminal.mode !== "floating-tab") return null;

  return (
    <FloatingWindow
      x={terminal.floating.x}
      y={terminal.floating.y}
      width={terminal.floating.width}
      height={terminal.floating.height}
      minWidth={400}
      minHeight={240}
      title={
        <>
          <TerminalIcon size={16} className="text-primary shrink-0" />
          <span className="text-ui-sm font-semibold truncate">Terminal</span>
        </>
      }
      onMove={handleMove}
      onResize={handleResize}
      onClose={() => setTerminalMode("hidden")}
      onExternalize={() => void handleExternalize()}
    >
      <Suspense fallback={null}>
        <Terminal />
      </Suspense>
    </FloatingWindow>
  );
}
