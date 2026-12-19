import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  BracketsAngle,
  DotsThree,
  FileHtml,
  ListBullets,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Printer,
} from "@phosphor-icons/react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { IconButton } from "@/shared/components/ui/icon-button";
import { formatShortcut, getIsMac } from "@/shared/lib/shortcuts";
import { useSettingsStore } from "@/shared/stores/settings";
import { useTheme } from "@/theme/ThemeProvider";
import { openFileAtLine } from "@/features/ai/components/openWorkspaceFile";
import { editorViewFor } from "@/features/editor/editorViews";

import { scrollToAnchor } from "./markdown/anchors";
import {
  copyAsHtml,
  printInBrowser,
  saveAsHtml,
  type ExportSource,
} from "./markdown/exportDocument";
import { FindBar } from "./markdown/FindBar";
import { Outline } from "./markdown/Outline";
import { useScrollSync } from "./markdown/useScrollSync";
import { MarkdownDocument } from "./MarkdownDocument";

const ZOOM_STEPS = [75, 90, 100, 110, 125, 150, 175, 200];

function nextStep(zoom: number, by: 1 | -1): number {
  const index = ZOOM_STEPS.indexOf(zoom) + by;
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index))];
}

/** Puts the cursor of the file's open editor on the line of a double-clicked block. */
function revealInEditor(target: EventTarget, path: string): void {
  const view = editorViewFor(path);
  const line = target instanceof Element && target.closest<HTMLElement>("[data-line]");
  if (!view || !line) return;
  const number = Math.min(view.state.doc.lines, Number(line.dataset.line));
  view.dispatch({
    selection: { anchor: view.state.doc.line(number).from },
    scrollIntoView: true,
  });
  view.focus();
}

/** A Markdown file as a document, with outline, find, zoom, export and links to other files. */
export function MarkdownViewer({
  path,
  source,
  documentUrl,
  title,
  actions,
  onOpenFile,
}: {
  path: string;
  source: string;
  documentUrl: string | null;
  title: ReactNode;
  /** Buttons of the surrounding panel, after the viewer's own. */
  actions?: ReactNode;
  /** Opens a linked file; without it, the file opens in the editor. */
  onOpenFile?: (path: string) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { resolvedMode } = useTheme();
  const [outline, setOutline] = useState(false);
  const [finding, setFinding] = useState(false);
  const [zoom, setZoom] = useState(100);
  const pendingAnchor = useRef<{ path: string; anchor: string } | null>(null);
  const findShortcut = useSettingsStore((state) => state.shortcuts["search.find"]);
  useScrollSync(scrollerRef, path);

  useEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [path]);

  // A followed link may name a section; the file's text can arrive after its path.
  useEffect(() => {
    const pending = pendingAnchor.current;
    if (!scrollerRef.current || pending?.path !== path) return;
    if (scrollToAnchor(scrollerRef.current, pending.anchor)) pendingAnchor.current = null;
  }, [path, source]);

  const openFile = useCallback(
    (file: string, anchor: string | null) => {
      pendingAnchor.current = anchor ? { path: file, anchor } : null;
      if (onOpenFile) onOpenFile(file);
      else void openFileAtLine(file, null);
    },
    [onOpenFile],
  );

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      setFinding(true);
    }
  };

  const withDocument = (run: (source: ExportSource) => Promise<void>) => () => {
    const article = scrollerRef.current?.querySelector("article");
    if (article) void run({ article, path, documentUrl });
  };

  return (
    <div className="flex h-full w-full flex-col outline-none" onKeyDown={onKeyDown}>
      <div className="flex h-tab shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-ui-xs text-fg-muted">
          {title}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            icon={ListBullets}
            size="sm"
            label="Outline"
            aria-pressed={outline}
            className={outline ? "bg-bg-active text-fg-default" : undefined}
            onClick={() => setOutline((shown) => !shown)}
          />
          <IconButton
            icon={MagnifyingGlass}
            size="sm"
            label="Find in document"
            shortcut={formatShortcut(findShortcut, getIsMac())}
            onClick={() => setFinding(true)}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<IconButton icon={DotsThree} size="sm" label="More preview actions" />}
            />
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                closeOnClick={false}
                disabled={zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                onClick={() => setZoom((current) => nextStep(current, 1))}
              >
                <MagnifyingGlassPlus size={14} />
                Zoom in
                <DropdownMenuShortcut>{zoom}%</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                closeOnClick={false}
                disabled={zoom === ZOOM_STEPS[0]}
                onClick={() => setZoom((current) => nextStep(current, -1))}
              >
                <MagnifyingGlassMinus size={14} />
                Zoom out
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={withDocument(copyAsHtml)}>
                <BracketsAngle size={14} />
                Copy as HTML
              </DropdownMenuItem>
              <DropdownMenuItem onClick={withDocument(saveAsHtml)}>
                <FileHtml size={14} />
                Export as HTML…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={withDocument(printInBrowser)}>
                <Printer size={14} />
                Print or save as PDF…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {actions}
        </div>
      </div>
      {finding && (
        <FindBar scrollerRef={scrollerRef} source={source} onClose={() => setFinding(false)} />
      )}
      <div className="flex min-h-0 flex-1">
        {outline && <Outline scrollerRef={scrollerRef} source={source} />}
        <div
          ref={scrollerRef}
          tabIndex={-1}
          data-mode={resolvedMode}
          className="markdown-canvas relative min-w-0 flex-1 overflow-auto outline-none"
          onDoubleClick={(event) => revealInEditor(event.target, path)}
        >
          <div style={{ zoom: zoom / 100 }}>
            <MarkdownDocument
              source={source}
              path={path}
              documentUrl={documentUrl}
              onOpenFile={openFile}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
