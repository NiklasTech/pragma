export interface BrowserDevice {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const BROWSER_DEVICES: BrowserDevice[] = [
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "phone-small", label: "Small phone", width: 360, height: 640 },
  { id: "tablet", label: "Tablet", width: 820, height: 1180 },
  { id: "laptop", label: "Laptop", width: 1280, height: 800 },
  { id: "desktop", label: "Desktop", width: 1920, height: 1080 },
];

export const BROWSER_ZOOMS = [50, 75, 100, 125, 150];

export interface BrowserView {
  deviceId: string | null;
  /** Turned from the way the device is usually held. */
  rotated: boolean;
  /** Percent; a device is scaled to fit the pane instead. */
  zoom: number;
}

export const DEFAULT_VIEW: BrowserView = { deviceId: null, rotated: false, zoom: 100 };

export interface FrameSize {
  /** The page's own size in CSS pixels, before scaling. */
  width: number;
  height: number;
  scale: number;
}

/** The size the page is laid out at, and how far it is scaled to be seen in the pane. */
export function frameSize(pane: { width: number; height: number }, view: BrowserView): FrameSize {
  const device = BROWSER_DEVICES.find((item) => item.id === view.deviceId);
  if (!device) {
    const scale = view.zoom / 100;
    return { width: pane.width / scale, height: pane.height / scale, scale };
  }
  const width = view.rotated ? device.height : device.width;
  const height = view.rotated ? device.width : device.height;
  const scale = Math.min(1, pane.width / width, pane.height / height);
  return { width, height, scale: scale > 0 ? scale : 1 };
}
