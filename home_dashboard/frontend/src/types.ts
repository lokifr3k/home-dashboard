export type Room = { id: string; name: string; bounds: [number, number, number, number]; floor: string; named: boolean };
export type Opening = { type: "door" | "window" | "glass" | "gap"; at: number; width: number; sill?: number };
export type Wall = {
  from: [number, number];
  to: [number, number];
  outward?: [number, number];
  rail?: boolean;
  openings: Opening[];
};
export type Furniture = { type: string; at: [number, number]; size: [number, number]; height?: number; turn?: number; tone?: string };

type Base = { /** "simulated" for the sample devices */ driver: string; id: string; room: string; name: string; look: string | null; /** x, height, z, and the way it faces in degrees */
  place: [number, number, number, number?]; available: boolean; rev: number };
export type SwitchDevice = Base & { kind: "light" | "switch"; limits: { dim?: boolean }; state: { on: boolean; brightness?: number } };
export type FanDevice = Base & { kind: "fan"; limits: { speeds: number }; state: { on: boolean; speed: number | null } };
export type AcDevice = Base & {
  kind: "ac";
  limits: { min: number; max: number; step: number; modes: string[]; fans: string[] };
  state: { on: boolean; temperature: number | null; mode: string | null; fan: string | null; room?: number | null };
};
export type Device = SwitchDevice | FanDevice | AcDevice;
export type Changes = Partial<{ on: boolean; brightness: number; speed: number; temperature: number; mode: string; fan: string }>;

export type House = { name: string; rooms: Room[]; walls: Wall[]; furniture: Furniture[] };

export type Hub = { address: string | null; status: "none" | "connecting" | "connected" | "unreachable" | "refused"; builtin: boolean };
/** A Home Assistant device that could be shown. */
export type Entity = {
  entity: string;
  name: string;
  kind: Device["kind"];
  area: string | null;
  available: boolean;
  room: string | null;
  light: boolean;
};
