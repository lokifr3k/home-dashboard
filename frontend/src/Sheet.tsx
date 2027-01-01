import { Sun } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { send, useStore } from "./store";
import { AcView, DeviceTile } from "./Tiles";
import type { Device, House, Room, SwitchDevice } from "./types";

export type Stop = "low" | "half" | "tall" | "full";
export const stopHeight = (stop: Stop, screen: number) =>
  stop === "low" ? 118 : Math.round(screen * { half: 0.5, tall: 0.62, full: 0.9 }[stop]);

/** The panel: a side column on a wide screen, and a sheet that is dragged up and down on a phone. */
export function Sheet({ wide, stop, onStop, screen, children }: { wide: boolean; stop: Stop; onStop: (s: Stop) => void; screen: number; children: ReactNode }) {
  const [pulled, setPulled] = useState<number | null>(null);
  const drag = useRef({ y: 0, height: 0, last: 0, speed: 0 });
  const height = pulled ?? stopHeight(stop, screen);

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, height, last: e.clientY, speed: 0 };
    setPulled(height);
  };
  const move = (e: PointerEvent) => {
    if (pulled === null) return;
    drag.current.speed = drag.current.last - e.clientY;
    drag.current.last = e.clientY;
    setPulled(Math.min(screen * 0.92, Math.max(96, drag.current.height + drag.current.y - e.clientY)));
  };
  const up = () => {
    if (pulled === null) return;
    // A flick carries on in its direction; a slow drag settles at the nearest stop.
    const aim = pulled + drag.current.speed * 14;
    const stops: Stop[] = ["low", "half", "full"];
    if (Math.abs(drag.current.last - drag.current.y) > 6)
      onStop(stops.reduce((a, b) => (Math.abs(stopHeight(b, screen) - aim) < Math.abs(stopHeight(a, screen) - aim) ? b : a)));
    setPulled(null);
  };
  return (
    <aside className="sheet" data-dragging={pulled !== null} style={wide ? undefined : { height }}>
      {!wide && (
        <button
          className="handle"
          aria-label={stop === "full" ? "Make the panel smaller" : "Make the panel bigger"}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => setPulled(null)}
          onClick={() => Math.abs(drag.current.last - drag.current.y) <= 6 && onStop(stop === "low" ? "half" : stop === "half" ? "full" : "half")}
        />
      )}
      {children}
    </aside>
  );
}

function Tabs({ rooms, devices, open }: { rooms: Room[]; devices: Device[]; open: string | null }) {
  const setView = useStore((s) => s.setView);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = bar.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (tab) bar.current!.scrollTo({ left: tab.offsetLeft - bar.current!.clientWidth / 2 + tab.offsetWidth / 2, behavior: "smooth" });
  }, [open]);
  return (
    <nav className="tabs" aria-label="Rooms" ref={bar}>
      <button aria-pressed={open === null} onClick={() => setView({ kind: "house" })}>All</button>
      {rooms.map((r) => {
        const lit = devices.filter((d) => d.room === r.id && d.kind === "light" && d.available && d.state.on).length;
        return (
          <button key={r.id} aria-pressed={open === r.id} onClick={() => setView({ kind: "room", id: r.id })}>
            {r.name}
            {lit > 0 && <b aria-label={`${lit} ${lit === 1 ? "light" : "lights"} on`}>{lit}</b>}
          </button>
        );
      })}
    </nav>
  );
}

/** One slider for every lamp in the room that can be dimmed. */
function RoomBrightness({ lights }: { lights: SwitchDevice[] }) {
  const on = lights.filter((d) => d.state.on);
  const real = on.length ? Math.round(on.reduce((sum, d) => sum + (d.state.brightness ?? 100), 0) / on.length) : 0;
  const [moving, setMoving] = useState<number | null>(null);
  const timer = useRef(0);
  const change = (value: number) => {
    setMoving(value);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      lights.forEach((d) => send(d, value ? { on: true, brightness: value } : { on: false }));
      setMoving(null);
    }, 220);
  };
  const value = moving ?? real;
  return (
    <label className="room-level">
      <Sun size={14} aria-hidden />
      <input type="range" min={0} max={100} value={value} aria-label="Room brightness" style={{ "--level": value / 100 } as CSSProperties} onChange={(e) => change(Number(e.target.value))} />
      <Sun size={20} aria-hidden />
    </label>
  );
}

export function RoomPanel({ house, devices, open }: { house: House; devices: Device[]; open: string | null }) {
  const acOpen = useStore((s) => s.acOpen);
  const ac = devices.find((d) => d.id === acOpen);
  if (ac?.kind === "ac")
    return (
      <div className="scroll" key={ac.id}>
        <AcView device={ac} />
      </div>
    );

  const rooms = house.rooms.filter((r) => devices.some((d) => d.room === r.id));
  const shown = open ? devices.filter((d) => d.room === open) : devices;
  const lights = shown.filter((d): d is SwitchDevice => d.kind === "light" && d.available);
  const lit = lights.filter((d) => d.state.on);
  const dimmable = lights.filter((d) => d.limits.dim);
  const sections = open ? rooms.filter((r) => r.id === open) : rooms;
  return (
    <>
      <Tabs rooms={house.rooms} devices={devices} open={open} />
      <div className="scroll" key={open ?? "all"}>
        <div className="summary">
          <h2>{open ? house.rooms.find((r) => r.id === open)?.name : "Whole home"}</h2>
          {lights.length > 0 && (
            <>
              <span>{lit.length} of {lights.length} on</span>
              <button disabled={lit.length === lights.length} onClick={() => lights.filter((d) => !d.state.on).forEach((d) => send(d, { on: true }))}>All on</button>
              <button disabled={!lit.length} onClick={() => lit.forEach((d) => send(d, { on: false }))}>All off</button>
            </>
          )}
        </div>
        {open && dimmable.length > 0 && <RoomBrightness lights={dimmable} />}
        {open && !shown.length && <p className="empty">No devices in this room yet. Add them in Settings.</p>}
        {sections.map((room) => (
          <section key={room.id} data-room={room.id}>
            {!open && <h3>{room.name}</h3>}
            <div className="tiles">
              {[...shown.filter((d) => d.room === room.id)]
                .sort((a, b) => Number(b.kind === "ac" || b.kind === "fan") - Number(a.kind === "ac" || a.kind === "fan"))
                .map((d) => <DeviceTile key={d.id} device={d} />)}
            </div>
          </section>
        ))}
        {open && dimmable.length > 0 && <p className="hint">Hold a light in the house and slide up or down to dim it, or drag across its tile.</p>}
      </div>
    </>
  );
}
