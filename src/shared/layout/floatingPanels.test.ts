import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useLayoutStore } from "./store";
import { createFloating, createPanel } from "./tree/operations";

const bounds = { x: 10, y: 20, width: 400, height: 300 };

describe("floating panels", () => {
  const editor = createPanel("editor");
  const preview = createFloating(createPanel("preview"), bounds);

  beforeEach(() => {
    useLayoutStore.setState({ root: editor, floating: [preview] });
  });

  it("closes without touching the panels behind it", () => {
    useLayoutStore.getState().closeFloatingPanel(preview.id);

    expect(useLayoutStore.getState().floating).toEqual([]);
    expect(useLayoutStore.getState().root).toEqual(editor);
  });

  it("comes back from its own window at its last place", () => {
    const layout = useLayoutStore.getState();
    layout.moveFloatingToExternal(preview.id, "floating-1");
    layout.dockExternalWindow("floating-1");

    expect(useLayoutStore.getState().floating).toEqual([{ ...preview, external: undefined }]);
    expect(useLayoutStore.getState().root).toEqual(editor);
  });
});
