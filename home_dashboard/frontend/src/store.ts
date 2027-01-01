import { useMemo } from "react";
import { create } from "zustand";
import type { Changes, Device, House, Hub, Room } from "./types";

type Pending = { key: number; id: string; changes: Changes };
/** What the camera shows: the whole house, the plan from above, or one room. */
export type View = { kind: "house" } | { kind: "plan" } | { kind: "room"; id: string };

type Store = {
  house: House | null;
  hub: Hub;
  confirmed: Device[]; // what the server last reported
  pending: Pending[]; // taps still on their way to the server
  connected: boolean;
  error: string | null;
  view: View;
  focused: { id: string; at: number } | null; // device last touched in the 3D view
  hour: number | null; // a time picked on the sky slider, or null to follow the clock
  preview: { id: string; changes: Changes } | null; // a slider being dragged, not sent yet
  holding: string | null; // the light being held in the house
  acOpen: string | null; // the AC whose dial is showing
  names: boolean; // room names over the house
  setView: (view: View) => void;
  showNames: (names: boolean) => void;
};

// Each phone or computer remembers this for itself. A browser may refuse to store anything.
const NAMES = "home3d-room-names";
const savedNames = () => {
  try {
    return localStorage.getItem(NAMES) !== "off";
  } catch {
    return true;
  }
};

export const useStore = create<Store>((set) => ({
  house: null,
  hub: { address: null, status: "none", builtin: false },
  confirmed: [],
  pending: [],
  connected: false,
  error: null,
  view: { kind: "house" },
  focused: null,
  hour: null,
  preview: null,
  holding: null,
  acOpen: null,
  names: savedNames(),
  setView: (view) => set({ view, acOpen: null }),
  showNames: (names) => {
    set({ names });
    try {
      localStorage.setItem(NAMES, names ? "on" : "off");
    } catch {
      // It still works until the page is closed.
    }
  },
}));

/** Devices as the person should see them: confirmed state with their own taps on top. */
export function useDevices(): Device[] {
  const confirmed = useStore((s) => s.confirmed);
  const pending = useStore((s) => s.pending);
  const preview = useStore((s) => s.preview);
  return useMemo(
    () => withPending(confirmed, preview ? [...pending, { key: -1, ...preview }] : pending),
    [confirmed, pending, preview],
  );
}

function withPending(devices: Device[], pending: Pending[]): Device[] {
  if (!pending.length) return devices;
  return devices.map((d) => {
    const mine = pending.filter((p) => p.id === d.id);
    if (!mine.length) return d;
    return { ...d, state: Object.assign({}, d.state, ...mine.map((p) => p.changes)) } as Device;
  });
}

function receive(device: Device) {
  useStore.setState((s) => ({
    confirmed: s.confirmed.map((d) => (d.id === device.id && device.rev >= d.rev ? device : d)),
  }));
}

let nextKey = 0;
let errorTimer = 0;
const queues = new Map<string, Promise<void>>();

function showError(error: string) {
  useStore.setState({ error });
  clearTimeout(errorTimer);
  errorTimer = window.setTimeout(() => useStore.setState({ error: null }), 6000);
}

/** Show the change at once, then send it. If it fails, the control goes back by itself. */
export function send(device: Device, changes: Changes) {
  const entry = { key: nextKey++, id: device.id, changes };
  useStore.setState((s) => ({ pending: [...s.pending, entry] }));
  const run = async () => {
    try {
      const res = await fetch(`api/devices/${encodeURIComponent(device.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
        signal: AbortSignal.timeout(30000),
      });
      const answer = await res.json().catch(() => ({}));
      if (res.ok) receive(answer);
      else showError(typeof answer.detail === "string" ? answer.detail : `${device.name} did not accept that.`);
    } catch {
      showError(`${device.name} did not respond. Try again.`);
    } finally {
      useStore.setState((s) => ({ pending: s.pending.filter((p) => p !== entry) }));
    }
  };
  queues.set(device.id, (queues.get(device.id) ?? Promise.resolve()).then(run));
}

/** While a slider moves: show the value without sending it. */
export const preview = (device: Device, changes: Changes) => useStore.setState({ preview: { id: device.id, changes } });

/** When the slider is let go: send the last value. */
export function commitPreview(device: Device) {
  const last = useStore.getState().preview;
  useStore.setState({ preview: null });
  if (last?.id === device.id) send(device, last.changes);
}

/** Lights that the big power button turned off, so a second press brings them back. */
let turnedOff: string[] = [];
export function powerButton(devices: Device[]) {
  const lights = devices.filter((d) => d.kind === "light" && d.available);
  const on = lights.filter((d) => d.state.on);
  if (on.length) {
    turnedOff = on.map((d) => d.id);
    on.forEach((d) => send(d, { on: false }));
  } else lights.filter((d) => turnedOff.includes(d.id)).forEach((d) => send(d, { on: true }));
}
export const canRestore = () => turnedOff.length > 0;

export function toggle(device: Device) {
  if (!device.available) return showError(`${device.name} is not responding.`);
  send(device, { on: !device.state.on });
}

/** A tap in the 3D view: switch the device and bring its controls into sight. */
export function tapInHouse(device: Device) {
  toggle(device);
  useStore.setState({ focused: { id: device.id, at: Date.now() } });
}

export function connect() {
  let wait = 1000;
  const open = () => {
    const ws = new WebSocket(new URL("ws", document.baseURI).href.replace(/^http/, "ws"));
    ws.onopen = () => {
      wait = 1000;
      useStore.setState({ connected: true });
    };
    ws.onmessage = (e) => {
      const message = JSON.parse(e.data);
      if (message.type === "house") {
        const { devices, hub, ...house } = message.house;
        // A room that was deleted in the plan editor can't stay open.
        useStore.setState((s) => ({ house, hub, confirmed: devices, view: s.view.kind === "room" && !house.rooms.some((r: Room) => r.id === (s.view as { id: string }).id) ? { kind: "house" } : s.view }));
      } else if (message.type === "hub") useStore.setState({ hub: message.hub });
      else if (message.type === "device") receive(message.device);
    };
    ws.onclose = () => {
      useStore.setState({ connected: false });
      setTimeout(open, wait);
      wait = Math.min(wait * 1.6, 10000);
    };
  };
  open();
}
