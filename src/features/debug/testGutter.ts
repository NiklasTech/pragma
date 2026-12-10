import { EditorView, gutter, GutterMarker } from "@codemirror/view";
import { RangeSet, type Text, type Extension } from "@codemirror/state";
import { findTests, type TestCase } from "./testCases";

class TestMarker extends GutterMarker {
  constructor(readonly test: TestCase) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof TestMarker && other.test.name === this.test.name;
  }

  override toDOM(): Node {
    const element = document.createElement("div");
    element.className = "cm-test-marker";
    element.title = `Debug ${this.test.name}`;
    element.setAttribute("aria-label", `Debug test ${this.test.name}`);
    return element;
  }
}

/**
 * A gutter with a start mark beside every test of a test file; a click debugs that test.
 * `getPath` reads the path of the open file, which tells the test framework.
 */
export function testGutter(
  getPath: () => string,
  onDebug: (file: string, test: TestCase) => void,
): Extension {
  const cache = new WeakMap<Text, { path: string; markers: RangeSet<TestMarker> }>();
  const markersOf = (view: EditorView) => {
    const path = getPath();
    const cached = cache.get(view.state.doc);
    if (cached && cached.path === path) return cached.markers;
    const doc = view.state.doc;
    const markers = RangeSet.of(
      findTests(path, doc.toString())
        .filter((test) => test.line <= doc.lines)
        .map((test) => new TestMarker(test).range(doc.line(test.line).from)),
      true,
    );
    cache.set(doc, { path, markers });
    return markers;
  };

  return [
    gutter({
      class: "cm-test-gutter",
      markers: markersOf,
      domEventHandlers: {
        mousedown: (view, line, event) => {
          if (!(event instanceof MouseEvent) || event.button !== 0) return false;
          let test: TestCase | undefined;
          markersOf(view).between(line.from, line.from, (_from, _to, marker) => {
            test = marker.test;
          });
          if (!test) return false;
          onDebug(getPath(), test);
          return true;
        },
      },
    }),
    EditorView.baseTheme({
      ".cm-test-gutter": { cursor: "pointer" },
      ".cm-test-marker": {
        width: "0",
        height: "0",
        margin: "3px 3px 0 4px",
        borderTop: "5px solid transparent",
        borderBottom: "5px solid transparent",
        borderLeft: "8px solid var(--color-status-success)",
        opacity: "0.7",
      },
      ".cm-test-marker:hover": { opacity: "1" },
    }),
  ];
}
