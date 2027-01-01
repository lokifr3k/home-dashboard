import type { Device, Room } from "./types";

const words: Record<string, string> = { fan_only: "Fan", heat_cool: "Heat/Cool", medium: "Mid" };
/** Home Assistant's own word for a mode, made readable. */
export const readable = (value: string) =>
  words[value] ?? value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export const degrees = (t: number) => `${Math.round(t * 10) / 10}°`;

/** Room and device, without repeating a room that is already in the device's name. */
export function fullName(d: Device, rooms: Room[]): string {
  const room = rooms.find((r) => r.id === d.room)?.name ?? "";
  return d.name.toLowerCase().startsWith(room.toLowerCase()) ? d.name : `${room} ${d.name}`;
}

export function describe(d: Device): string {
  if (!d.available) return "not responding";
  if (!d.state.on) return "off";
  if (d.kind === "fan" && d.state.speed && d.limits.speeds) return `speed ${d.state.speed}`;
  if (d.kind === "light" && d.limits.dim) return `on, ${d.state.brightness ?? 100}%`;
  if (d.kind === "ac" && d.state.temperature !== null) return degrees(d.state.temperature);
  return "on";
}
