import type { HastNode } from "./hast";

/** A 16 px Octicon as GitHub places it inside a document. */
export function octicon(path: string): HastNode {
  return {
    type: "element",
    tagName: "svg",
    properties: {
      className: ["octicon"],
      viewBox: "0 0 16 16",
      width: 16,
      height: 16,
      ariaHidden: "true",
    },
    children: [{ type: "element", tagName: "path", properties: { d: path }, children: [] }],
  };
}
