export interface TextMatch {
  startNode: number;
  startOffset: number;
  endNode: number;
  endOffset: number;
}

/** Finds a phrase in the text nodes of one block, also where bold or links split it up. */
export function findInTexts(texts: readonly string[], query: string): TextMatch[] {
  if (!query) return [];
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    starts.push(length);
    length += text.length;
  }
  const locate = (index: number, end: boolean) => {
    let node = starts.length - 1;
    while (node > 0 && (end ? starts[node] >= index : starts[node] > index)) node -= 1;
    return { node, offset: index - starts[node] };
  };
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "giu");
  return [...texts.join("").matchAll(pattern)].map((match) => {
    const start = locate(match.index, false);
    const end = locate(match.index + match[0].length, true);
    return {
      startNode: start.node,
      startOffset: start.offset,
      endNode: end.node,
      endOffset: end.offset,
    };
  });
}
