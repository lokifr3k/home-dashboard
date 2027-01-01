import { AirVent, Droplets, Fan, Lightbulb, Plug, Tv } from "lucide-react";
import type { Device } from "./types";

export function DeviceIcon({ device, size = 18 }: { device: Device; size?: number }) {
  const props = { size, strokeWidth: 1.9, "aria-hidden": true };
  if (device.kind === "light") return <Lightbulb {...props} />;
  if (device.kind === "fan") return <Fan {...props} />;
  if (device.kind === "ac") return <AirVent {...props} />;
  if (device.look === "tv") return <Tv {...props} />;
  if (device.look === "heater") return <Droplets {...props} />;
  return <Plug {...props} />;
}
