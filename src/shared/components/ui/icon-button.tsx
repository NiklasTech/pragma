import type { Icon, IconWeight } from "@phosphor-icons/react";

import { cn } from "@/shared/lib/utils";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** The two icon sizes of the interface: inline and in buttons. */
export const ICON_SIZE = { sm: 14, md: 16 } as const;

type ButtonProps = React.ComponentProps<typeof Button>;

interface IconButtonProps extends Omit<ButtonProps, "children" | "size" | "variant"> {
  icon: Icon;
  /** Read by screen readers and shown as a tooltip. */
  label: string;
  size?: keyof typeof ICON_SIZE;
  /** Shortcut shown after the label in the tooltip, for example "⌘K". */
  shortcut?: string;
  /** Filled icons mark a toggle that is on. */
  weight?: IconWeight;
  /** Where the tooltip opens; beside the icon when icons are stacked. */
  side?: React.ComponentProps<typeof TooltipContent>["side"];
}

/** A ghost button with only an icon; the label is its accessible name and tooltip. */
export function IconButton({
  icon: IconComponent,
  label,
  size = "md",
  shortcut,
  weight,
  side,
  className,
  ...props
}: IconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            aria-label={label}
            className={cn(size === "md" ? "size-7" : "size-6", className)}
            {...props}
          />
        }
      >
        <IconComponent size={ICON_SIZE[size]} weight={weight} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {shortcut && <span className="font-mono text-fg-subtle">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
