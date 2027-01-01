import { commitPreview, preview, useStore } from "./store";
import type { Device } from "./types";

const HOLD = 320; // milliseconds before a press becomes a hold
const TRAVEL = 150; // pixels from dark to full
const SLIP = 9; // a finger is never quite still

export const canDim = (d: Device) => d.kind === "light" && !!d.limits.dim && d.available;
export const lightLevel = (d: Device) => (d.kind === "light" && d.available && d.state.on ? (d.state.brightness ?? 100) : 0);

let justHeld = false;
/** True right after a hold, so that the click that ends it does not also switch the light. */
export const endedHold = () => justHeld;

/**
 * Press and hold a light, then slide up or down to dim it. Used by the buttons
 * in a room and by the lamps themselves. `onHold` runs when the hold begins.
 */
export function pressLight(device: Device, start: PointerEvent, onHold?: () => void, onEnd?: () => void) {
  if (device.kind !== "light" || !device.available || start.button > 0) return;
  const from = lightLevel(device);
  let y = start.clientY;
  let held = false;
  const timer = setTimeout(() => {
    held = true;
    onHold?.();
    useStore.setState({ holding: device.id });
    navigator.vibrate?.(12);
  }, HOLD);

  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    if (!held) {
      // Moving off before the hold begins means turning the house, not dimming.
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > SLIP) finish();
      else y = e.clientY;
    } else if (canDim(device)) preview(device, { on: true, brightness: Math.round(Math.min(100, Math.max(1, from + ((y - e.clientY) / TRAVEL) * 100))) });
  };
  const end = (e: PointerEvent) => e.pointerId === start.pointerId && finish();
  function finish() {
    clearTimeout(timer);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!held) return;
    justHeld = true;
    setTimeout(() => (justHeld = false), 60);
    if (useStore.getState().preview?.id === device.id) commitPreview(device);
    setTimeout(() => useStore.getState().holding === device.id && useStore.setState({ holding: null }), canDim(device) ? 0 : 1100);
    onEnd?.();
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
