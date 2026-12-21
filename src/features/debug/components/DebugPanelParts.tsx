import type { Icon } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";

export function ToolbarButton({
  icon: Icon,
  title,
  disabled,
  onClick,
}: {
  icon: Icon;
  title: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      title={title}
      className="text-fg-muted"
    >
      <Icon size={12} />
    </Button>
  );
}
