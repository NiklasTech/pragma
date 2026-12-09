const UNITS = ["B", "kB", "MB", "GB", "TB"];

/** A size the way the docker CLI prints it, in decimal units. */
export function dockerSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(value < 10 ? 1 : 0)} ${UNITS[unit]}`;
}

/** Which containers use an image, volume or network, or that none does. */
export function usedBy(containers: readonly string[]): string {
  if (containers.length === 0) return "unused";
  if (containers.length <= 2) return `used by ${containers.join(", ")}`;
  return `used by ${containers[0]} and ${containers.length - 1} more`;
}
