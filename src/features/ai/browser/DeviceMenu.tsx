import { DeviceMobile, DeviceRotate } from "@phosphor-icons/react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { IconButton } from "@/shared/components/ui/icon-button";

import { BROWSER_DEVICES, BROWSER_ZOOMS, type BrowserView } from "./frameSize";

const FILL = "fill";

/** Shows the page at a device's size, or at another zoom. */
export function DeviceMenu({
  view,
  onChange,
}: {
  view: BrowserView;
  onChange: (view: BrowserView) => void;
}) {
  const changed = view.deviceId !== null || view.zoom !== 100;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <IconButton
            icon={DeviceMobile}
            size="sm"
            label="Device and zoom"
            className={changed ? "bg-bg-active text-fg-default" : undefined}
          />
        }
      />
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuRadioGroup
          value={view.deviceId ?? FILL}
          onValueChange={(id: string) =>
            onChange({ ...view, deviceId: id === FILL ? null : id, rotated: false })
          }
        >
          <DropdownMenuLabel>Size</DropdownMenuLabel>
          <DropdownMenuRadioItem value={FILL}>Fill the pane</DropdownMenuRadioItem>
          {BROWSER_DEVICES.map((device) => (
            <DropdownMenuRadioItem key={device.id} value={device.id}>
              {device.label}
              <DropdownMenuShortcut>
                {device.width} × {device.height}
              </DropdownMenuShortcut>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {view.deviceId ? (
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onChange({ ...view, rotated: !view.rotated })}>
              <DeviceRotate size={14} />
              Rotate
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : (
          <DropdownMenuRadioGroup
            value={String(view.zoom)}
            onValueChange={(zoom: string) => onChange({ ...view, zoom: Number(zoom) })}
          >
            <DropdownMenuLabel>Zoom</DropdownMenuLabel>
            {BROWSER_ZOOMS.map((zoom) => (
              <DropdownMenuRadioItem key={zoom} value={String(zoom)}>
                {zoom}%
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
