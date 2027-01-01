import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { DeviceIcon } from "../icons";
import { canDim, endedHold, lightLevel, pressLight } from "../hold";
import { degrees, describe, fullName } from "../labels";
import { tapInHouse, useStore, type View } from "../store";
import type { Device, Room } from "../types";

const elements = new Map<string, { el: HTMLElement; at: [number, number, number]; half?: number }>();
const GAP = 31; // pixels between the middles of two stacked labels
const point = new THREE.Vector3();

const track = (key: string, at: [number, number, number]) => (el: HTMLElement | null) => {
  if (el) elements.set(key, { el, at });
  else elements.delete(key);
};

/** Inside the 3D canvas: keeps each label over its place in the house as the camera moves. */
export function PinTracker() {
  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld();
    const taken: { x: number; y: number; half: number }[] = [];
    for (const [key, pin] of elements) {
      const { el, at } = pin;
      const isHeld = key.startsWith("held:");
      pin.half ||= el.offsetWidth / 2;
      point.set(...at).project(camera);
      const x = ((point.x + 1) / 2) * size.width;
      let y = ((1 - point.y) / 2) * size.height;
      // Labels that would cover each other make room, most in need first.
      for (const other of isHeld ? [] : taken)
        if (Math.abs(other.x - x) < other.half + pin.half - 4 && Math.abs(other.y - y) < GAP) y = other.y + GAP;
      if (isHeld) el.dataset.below = String(y < 250); // no room above, so open downwards
      else taken.push({ x, y, half: pin.half });
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.visibility = point.z < 1 ? "visible" : "hidden";
    }
  });
  return null;
}

function RoomPin({ room, devices }: { room: Room; devices: Device[] }) {
  const setView = useStore((s) => s.setView);
  const [x0, z0, x1, z1] = room.bounds;
  const live = devices.filter((d) => d.available && d.state.on);
  const lit = live.some((d) => d.kind === "light");
  const ac = live.find((d) => d.kind === "ac");
  return (
    <button ref={track(`room:${room.id}`, [(x0 + x1) / 2, 0.8, (z0 + z1) / 2 + 0.3])} className="pin room-pin" onClick={() => setView({ kind: "room", id: room.id })}>
      <span className="pin-face">
        <i data-lit={lit} />
        {room.name}
        {ac?.kind === "ac" && ac.state.temperature !== null && <b>{degrees(ac.state.temperature)}</b>}
      </span>
    </button>
  );
}

/** The brightness column over a light that is being held. */
function Dimmer({ device }: { device: Device }) {
  const level = lightLevel(device);
  return (
    <div ref={track(`held:${device.id}`, [device.place[0], device.place[1], device.place[2]])} className="held">
      {canDim(device) ? (
        <span className="dimmer">
          <span style={{ height: `${level}%` }} />
          <b>{level}%</b>
        </span>
      ) : (
        <span className="no-dim">This light is on/off only</span>
      )}
    </div>
  );
}

function DevicePin({ device, rooms }: { device: Device; rooms: Room[] }) {
  const name = fullName(device, rooms);
  let text: string | null = null;
  if (device.available && device.state.on) {
    if (device.kind === "fan" && device.state.speed) text = String(device.state.speed);
    if (device.kind === "ac" && device.state.temperature !== null) text = degrees(device.state.temperature);
  }
  return (
    <button
      ref={track(`device:${device.id}`, [device.place[0], device.place[1], device.place[2]])}
      className="pin device-pin"
      data-kind={device.kind}
      data-missing={!device.available}
      aria-pressed={device.available && device.state.on}
      aria-label={name}
      title={`${name}: ${describe(device)}`}
      onPointerDown={(e) => pressLight(device, e.nativeEvent)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => !endedHold() && tapInHouse(device)}
    >
      <span className="pin-face">
        <DeviceIcon device={device} size={16} />
        {text}
      </span>
    </button>
  );
}

/** Over the canvas: room names when the whole house shows, and devices inside a room. */
export function PinLayer({ devices, rooms, view }: { devices: Device[]; rooms: Room[]; view: View }) {
  const holding = useStore((s) => s.holding);
  const names = useStore((s) => s.names);
  const held = devices.find((d) => d.id === holding);
  return (
    <div className="pins">
      {view.kind === "room"
        ? devices.filter((d) => d.room === view.id).map((d) => <DevicePin key={d.id} device={d} rooms={rooms} />)
        : names && rooms.filter((r) => r.named).map((r) => <RoomPin key={r.id} room={r} devices={devices.filter((d) => d.room === r.id)} />)}
      {held && <Dimmer key={held.id} device={held} />}
    </div>
  );
}
