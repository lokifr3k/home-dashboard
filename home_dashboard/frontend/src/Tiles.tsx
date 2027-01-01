import { ChevronLeft, Minus, Plus, Power } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { DeviceIcon } from "./icons";
import { degrees, describe, readable } from "./labels";
import { commitPreview, preview, send, toggle, useStore } from "./store";
import type { AcDevice, Device, FanDevice, SwitchDevice } from "./types";

const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/** Scrolls to a tile and pulses it after its device was tapped in the house. */
function useFocus(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useStore((s) => (s.focused?.id === id ? s.focused.at : 0));
  useEffect(() => {
    if (!focused || !ref.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
    if (!still) ref.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.03)" }, { transform: "scale(1)" }], { duration: 320, easing: "ease-out" });
  }, [focused]);
  return ref;
}

function SwitchTile({ device }: { device: SwitchDevice }) {
  const ref = useFocus(device.id);
  const drag = useRef({ x: 0, moving: false });
  const on = device.available && device.state.on;
  const dims = device.kind === "light" && !!device.limits.dim && device.available;
  const level = !on ? 0 : dims ? (device.state.brightness ?? 100) : 100;

  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dims || !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!drag.current.moving) {
      if (Math.abs(e.clientX - drag.current.x) < 9) return;
      drag.current.moving = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    preview(device, { on: true, brightness: Math.round(Math.min(100, Math.max(1, ((e.clientX - box.left) / box.width) * 100))) });
  };
  const stop = () => drag.current.moving && commitPreview(device);

  return (
    <div ref={ref} className="tile" data-on={on} data-kind={device.kind} style={{ "--level": `${level}%` } as CSSProperties}>
      <button
        role="switch"
        aria-checked={on}
        aria-label={device.name}
        disabled={!device.available}
        onPointerDown={(e) => (drag.current = { x: e.clientX, moving: false })}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onClick={() => !drag.current.moving && toggle(device)}
      >
        <span className="badge"><DeviceIcon device={device} size={20} /></span>
        <span className="words">
          <strong>{device.name}</strong>
          <small>{on && dims ? `${level}%` : capital(describe(device))}</small>
        </span>
      </button>
    </div>
  );
}

function PowerKey({ device }: { device: Device }) {
  const on = device.available && device.state.on;
  return (
    <button className="power" role="switch" aria-checked={on} aria-label={`${device.name} power`} disabled={!device.available} onClick={() => toggle(device)}>
      <Power size={19} aria-hidden />
    </button>
  );
}

/** One row of options with a thumb that slides to the chosen one. */
export function Choice(props: { label: string; value: string | null; options: string[]; onPick: (value: string) => void; words?: (value: string) => string }) {
  const at = props.value === null ? -1 : props.options.indexOf(props.value);
  const single = props.options.length <= 6;
  return (
    <div className="choice" data-single={single} role="group" aria-label={props.label} style={{ "--count": props.options.length, "--at": at } as CSSProperties}>
      {single && at >= 0 && <i aria-hidden />}
      {props.options.map((o) => (
        <button key={o} aria-pressed={o === props.value} onClick={() => props.onPick(o)}>
          {(props.words ?? readable)(o)}
        </button>
      ))}
    </div>
  );
}

function FanCard({ device }: { device: FanDevice }) {
  const ref = useFocus(device.id);
  const on = device.available && device.state.on;
  const { speeds } = device.limits;
  const { speed } = device.state;
  return (
    <div ref={ref} className="card" data-on={on} data-kind="fan" style={{ "--turn": `${2.6 - 2 * ((speed ?? 1) / (speeds || 1))}s` } as CSSProperties}>
      <div className="card-top">
        <span className="badge"><DeviceIcon device={device} size={20} /></span>
        <span className="words">
          <strong>{device.name}</strong>
          <small>{capital(describe(device))}</small>
        </span>
        <PowerKey device={device} />
      </div>
      {device.available && speeds > 1 && (
        <Choice
          label={`${device.name} speed`}
          value={on && speed ? String(speed) : null}
          options={Array.from({ length: speeds }, (_, i) => String(i + 1))}
          onPick={(s) => send(device, { on: true, speed: Number(s) })}
        />
      )}
    </div>
  );
}

function acWords(device: AcDevice) {
  if (!device.available) return "Not responding";
  const room = typeof device.state.room === "number" ? `room ${degrees(device.state.room)}` : null;
  return [device.state.on ? readable(device.state.mode ?? "On") : "Off", room].filter(Boolean).join(", ");
}

function Step({ device, by }: { device: AcDevice; by: 1 | -1 }) {
  const { min, max, step } = device.limits;
  const now = device.state.temperature ?? min;
  const next = Math.min(max, Math.max(min, now + by * step));
  return (
    <button className="step" aria-label={by > 0 ? "Warmer" : "Cooler"} disabled={!device.available || !device.state.on || next === now} onClick={() => send(device, { temperature: next })}>
      {by > 0 ? <Plus size={18} aria-hidden /> : <Minus size={18} aria-hidden />}
    </button>
  );
}

function AcCard({ device }: { device: AcDevice }) {
  const ref = useFocus(device.id);
  const on = device.available && device.state.on;
  const open = () => useStore.setState({ view: { kind: "room", id: device.room }, acOpen: device.id });
  return (
    <div ref={ref} className="card" data-on={on} data-kind="ac">
      <div className="card-top">
        <button className="card-open" aria-label={`${device.name} settings`} onClick={open}>
          <span className="badge"><DeviceIcon device={device} size={20} /></span>
          <span className="words">
            <strong>{device.name}</strong>
            <small>{acWords(device)}</small>
          </span>
        </button>
        {device.state.temperature !== null && (
          <span className="mini">
            <Step device={device} by={-1} />
            <output>{degrees(device.state.temperature)}</output>
            <Step device={device} by={1} />
          </span>
        )}
        <PowerKey device={device} />
      </div>
    </div>
  );
}

const SWEEP = 270; // degrees of the dial that are used
const R = 104;
const LENGTH = 2 * Math.PI * R;

function Dial({ device }: { device: AcDevice }) {
  const { min, max, step } = device.limits;
  const on = device.available && device.state.on;
  const now = device.state.temperature ?? min;
  const share = (now - min) / (max - min || 1);
  const svg = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);

  const read = (e: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    const clockwise = ((Math.atan2(y, x) * 180) / Math.PI - 135 + 720) % 360; // from the bottom left
    if (clockwise > SWEEP) return clockwise > SWEEP + 45 ? min : max; // in the gap: the nearer end
    return Math.round((min + (clockwise / SWEEP) * (max - min)) / step) * step;
  };
  const set = (e: PointerEvent) => preview(device, { temperature: Math.min(max, Math.max(min, read(e))) });

  const angle = ((135 + share * SWEEP) * Math.PI) / 180;
  return (
    <div className="dial" data-on={on} data-dragging={dragging}>
      <svg ref={svg} viewBox="-130 -130 260 260">
        <defs>
          <linearGradient id="arc" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#2f6bff" />
            <stop offset="1" stopColor="#7cc8ff" />
          </linearGradient>
        </defs>
        {Array.from({ length: 28 }, (_, i) => (
          <line key={i} className="tick" x1="0" y1="-88" x2="0" y2={i % 3 ? -84 : -81} transform={`rotate(${i * 10 - 135})`} />
        ))}
        <circle className="track" r={R} strokeDasharray={`${(LENGTH * SWEEP) / 360} ${LENGTH}`} transform="rotate(135)" />
        <circle className="fill" r={R} strokeDasharray={`${(LENGTH * SWEEP * share) / 360} ${LENGTH}`} transform="rotate(135)" />
        <circle className="knob" r="13" style={{ transform: `rotate(${(angle * 180) / Math.PI}deg) translateX(${R}px)` }} />
        <circle
          className="grab"
          r={R}
          role="slider"
          tabIndex={on ? 0 : -1}
          aria-label="Set temperature"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={now}
          aria-disabled={!on}
          onPointerDown={(e) => {
            if (!on) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            set(e);
          }}
          onPointerMove={(e) => dragging && set(e)}
          onPointerUp={() => {
            if (dragging) commitPreview(device);
            setDragging(false);
          }}
          onPointerCancel={() => {
            useStore.setState({ preview: null });
            setDragging(false);
          }}
          onKeyDown={(e) => {
            const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[e.key];
            if (!by || !on) return;
            e.preventDefault();
            send(device, { temperature: Math.min(max, Math.max(min, now + by)) });
          }}
        />
      </svg>
      <div className="reading">
        <span>{on ? readable(device.state.mode ?? "on") : "Off"}</span>
        <output>{device.state.temperature === null ? "--" : degrees(now)}</output>
      </div>
      <div className="steps">
        <Step device={device} by={-1} />
        <Step device={device} by={1} />
      </div>
    </div>
  );
}

export function AcView({ device }: { device: AcDevice }) {
  const { modes, fans } = device.limits;
  return (
    <div className="ac-view">
      <div className="ac-head">
        <button className="round" aria-label="Back" onClick={() => useStore.setState({ acOpen: null })}><ChevronLeft size={21} aria-hidden /></button>
        <div>
          <h2>{device.name}</h2>
          <p>{acWords(device)}</p>
        </div>
        <PowerKey device={device} />
      </div>
      <Dial device={device} />
      <div className="ac-options" data-off={!device.state.on}>
        {modes.length > 1 && (
          <div>
            <h3>Mode</h3>
            <Choice label="AC mode" value={device.state.mode} options={modes} onPick={(mode) => send(device, { mode })} />
          </div>
        )}
        {fans.length > 1 && (
          <div>
            <h3>Fan</h3>
            <Choice label="AC fan speed" value={device.state.fan} options={fans} onPick={(fan) => send(device, { fan })} />
          </div>
        )}
      </div>
    </div>
  );
}

export function DeviceTile({ device }: { device: Device }) {
  if (device.kind === "fan") return <FanCard device={device} />;
  if (device.kind === "ac") return <AcCard device={device} />;
  return <SwitchTile device={device} />;
}
