import {
  createElement,
  isValidElement,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { defaultComponents, type Streamdown } from "streamdown";

import { CodeBlock } from "./markdown/CodeBlock";

type Components = NonNullable<ComponentProps<typeof Streamdown>["components"]>;

const DefaultCode = defaultComponents.code;

/** The bare HTML element; GitHub's stylesheet does the rest. */
function plain(tag: string) {
  return function Plain({ node: _node, ...props }: { node?: unknown; children?: ReactNode }) {
    return createElement(tag, props);
  };
}

/** A height in the file wins over the app's reset, which makes every image's height automatic. */
function imageSize(
  width: string | number | undefined,
  height: string | number | undefined,
): CSSProperties | undefined {
  if (!height || width) return undefined;
  return { height: /^\d+$/.test(`${height}`) ? `${height}px` : height };
}

const bare = Object.fromEntries(
  [...Object.keys(defaultComponents), "inlineCode", "input"].map((tag) => [
    tag,
    plain(tag === "inlineCode" ? "code" : tag),
  ]),
);

export const githubComponents: Components = {
  ...bare,
  img: ({ node: _node, alt, ...props }) => (
    <img {...props} alt={alt ?? ""} style={imageSize(props.width, props.height)} />
  ),
  pre: ({ node, children }) => {
    const line = node?.properties?.dataLine;
    const at = typeof line === "string" ? line : undefined;
    if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) {
      return <pre data-line={at}>{children}</pre>;
    }
    const { className, children: content } = children.props;
    const code = typeof content === "string" ? content.replace(/\n$/, "") : "";
    const lang = /language-(\S+)/.exec(className ?? "")?.[1] ?? "";
    // Streamdown draws diagrams, with zoom, full screen and download.
    if (lang === "mermaid") {
      return (
        <div data-line={at} data-mermaid-source={code}>
          <DefaultCode {...children.props} data-block="true" />
        </div>
      );
    }
    return <CodeBlock code={code} lang={lang} line={at} />;
  },
};
