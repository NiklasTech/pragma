export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start?: { line?: number } };
}

export function visitElements(node: HastNode, visit: (element: HastNode) => void): void {
  if (node.type === "element") visit(node);
  node.children?.forEach((child) => visitElements(child, visit));
}

export function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}
