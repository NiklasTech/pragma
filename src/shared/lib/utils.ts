import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without the custom scales, `text-ui-xs text-fg-muted` would be merged as two colors and drop the size.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "ui-3xs",
        "ui-2xs",
        "ui-xs",
        "ui-sm",
        "ui-base",
        "ui-md",
        "ui-lg",
        "ui-xl",
        "ui-2xl",
        "editor",
      ],
      leading: ["ui-2xs", "ui-xs", "ui-sm", "ui-base", "ui-md", "ui-lg", "editor"],
      radius: ["2xs", "pill", "tab", "control", "well", "sheet"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
