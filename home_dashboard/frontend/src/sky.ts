import * as THREE from "three";

/**
 * The time of day in the scene. `sky.hour` glides towards the wanted hour, and
 * the page background, the panel tint and the light in the house all follow it.
 */
export const sky = { hour: clockHour(), night: 1, dusk: 0 };

export function clockHour() {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

export const formatHour = (hour: number) => {
  const minutes = Math.round(hour * 60) % 1440;
  return new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

const smooth = THREE.MathUtils.smoothstep;

/** Height of the sun: 1 at noon, 0 at 6 in the morning and evening, -1 at midnight. */
export const sunHeight = (hour: number) => Math.sin(((hour - 6) / 12) * Math.PI);

type Shades = { night: string; dusk: string; day: string };
const shades: Record<string, Shades> = {
  "--sky-top": { night: "#0b1024", dusk: "#4c5688", day: "#2766c4" },
  "--sky-bottom": { night: "#1c2350", dusk: "#d99b88", day: "#a5cff2" },
  "--panel": { night: "#13182b", dusk: "#25294a", day: "#173763" },
  "--panel-low": { night: "#0f1323", dusk: "#1d213d", day: "#122c51" },
};
const mixed = new THREE.Color();
const other = new THREE.Color();

export function shade(name: string | Shades, into = mixed): THREE.Color {
  const s = typeof name === "string" ? shades[name] : name;
  into.set(s.day).lerp(other.set(s.night), sky.night);
  return into.lerp(other.set(s.dusk), sky.dusk);
}

/** Step towards the wanted hour, the short way round the clock. Returns true while still moving. */
export function moveSky(wanted: number, step: number): boolean {
  const gap = ((((wanted - sky.hour) % 24) + 36) % 24) - 12;
  const moving = Math.abs(gap) > 0.01;
  sky.hour = (sky.hour + (moving ? gap * step : gap) + 24) % 24;
  const sun = sunHeight(sky.hour);
  sky.night = 1 - smooth(sun, -0.28, 0.16);
  sky.dusk = 0.85 * smooth(sun, -0.3, -0.02) * (1 - smooth(sun, 0.02, 0.36));
  return moving;
}

export function paintPage() {
  const root = document.documentElement.style;
  for (const name in shades) root.setProperty(name, `#${shade(name).getHexString()}`);
  root.setProperty("--stars", String(Math.max(0, sky.night - sky.dusk)));
}
