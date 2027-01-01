import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { endedHold, pressLight } from "../hold";
import { sky } from "../sky";
import { tapInHouse } from "../store";
import type { AcDevice, Device, FanDevice, Furniture, Room, SwitchDevice } from "../types";
import { calm, easeStep, useAmbient } from "./ambient";
import { fadeLamps, lampGlow, materials, placeLamps, softSpot } from "./lighting";

const screenOn = new THREE.MeshBasicMaterial({ color: "#7fb4ff" });
const ledOn = new THREE.MeshBasicMaterial({ color: "#ff8a4a" });
const shadeOff = new THREE.Color("#9aa0b4");
const shadeOn = new THREE.Color("#ffe0ac");

function Lamp({ index }: { index: number }) {
  const ring = useMemo(() => new THREE.MeshBasicMaterial(), []);
  const halo = useMemo(
    () => new THREE.SpriteMaterial({ map: softSpot, color: "#ffb45e", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    [],
  );
  useFrame(() => {
    const glow = lampGlow(index);
    ring.color.copy(shadeOff).multiplyScalar(1 - 0.55 * sky.night).lerp(shadeOn, Math.min(1, glow * 1.4));
    halo.opacity = glow * (0.28 + 0.42 * sky.night);
  });
  return (
    <group>
      <mesh material={materials.dark} position-y={0.22}>
        <cylinderGeometry args={[0.01, 0.01, 0.36]} />
      </mesh>
      <mesh material={materials.white} position-y={0.03} castShadow>
        <cylinderGeometry args={[0.24, 0.27, 0.05, 40]} />
      </mesh>
      <mesh material={ring} position-y={-0.012}>
        <cylinderGeometry args={[0.272, 0.25, 0.04, 40]} />
      </mesh>
      <sprite material={halo} scale={[1.7, 1.7, 1]} position-y={-0.05} />
    </group>
  );
}

function CeilingFan({ device }: { device: FanDevice }) {
  const blades = useRef<THREE.Group>(null);
  const blur = useRef<THREE.MeshBasicMaterial>(null);
  const spin = useRef(0);
  const on = device.available && device.state.on;
  const pace = on ? ((device.state.speed ?? 1) / (device.limits.speeds || 1)) * 6 : 0;
  useAmbient(on);
  useFrame(({ invalidate }, delta) => {
    const target = on && !calm.matches ? 2 + pace * 2.1 : 0; // radians a second
    // Heavy blades: quick to pick up, slow to coast down.
    spin.current += (target - spin.current) * easeStep(delta, target > spin.current ? 1.6 : 0.8);
    if (target === 0 && spin.current < 0.04) spin.current = 0;
    if (blades.current) blades.current.rotation.y -= spin.current * Math.min(delta, 0.05);
    if (blur.current) blur.current.opacity = Math.max(0, spin.current - 5) * 0.022;
    if (spin.current > 0 && target === 0) invalidate();
  });
  return (
    <group>
      <mesh material={materials.dark} position-y={0.2}>
        <cylinderGeometry args={[0.018, 0.018, 0.3]} />
      </mesh>
      <mesh material={materials.white} castShadow>
        <cylinderGeometry args={[0.13, 0.1, 0.13, 28]} />
      </mesh>
      <group ref={blades}>
        {[0, 1, 2].map((i) => (
          <group key={i} rotation-y={(i * Math.PI * 2) / 3}>
            <mesh material={materials.darkWood} position={[0.42, 0, 0]} rotation-x={0.16} castShadow>
              <boxGeometry args={[0.64, 0.015, 0.13]} />
            </mesh>
          </group>
        ))}
      </group>
      <mesh rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.74, 48]} />
        <meshBasicMaterial ref={blur} color="#c9b8a8" transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

const airColour: Record<string, string> = { cool: "#58b4ff", dry: "#7fe0c4", heat: "#ff9b5c" };

/** Ribbons of air that leave the vent, spread and fall. The shader slides bright streaks along them. */
function airRibbons() {
  const place: number[] = [];
  const along: number[] = [];
  const seed: number[] = [];
  const index: number[] = [];
  const ribbons = 20;
  const steps = 18;
  for (let r = 0; r < ribbons; r++) {
    const x = (r / (ribbons - 1) - 0.5) * 0.84;
    const reach = 0.75 + 0.35 * Math.sin(r * 2.4);
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const drift = x * (1 + u * 0.5) + Math.sin(u * 3 + r) * 0.05 * u;
      const width = 0.007 + 0.016 * u;
      for (const side of [-1, 1]) {
        place.push(drift + side * width, -0.13 - 1.5 * u ** 1.25, 0.1 + reach * Math.sin(u * 1.45));
        along.push(u);
        seed.push((r * 0.381966) % 1);
      }
      if (i < steps) {
        const a = (r * (steps + 1) + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(place, 3));
  g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
  g.setAttribute("seed", new THREE.Float32BufferAttribute(seed, 1));
  g.setIndex(index);
  return g;
}

const fanPace: Record<string, number> = { low: 0.35, medium: 0.6, high: 0.95 };

function AirConditioner({ device }: { device: AcDevice }) {
  const on = device.available && device.state.on;
  const ribbons = useMemo(airRibbons, []);
  const flap = useRef<THREE.Mesh>(null);
  const air = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { time: { value: 0 }, power: { value: 0 }, colour: { value: new THREE.Color(airColour.cool) } },
        vertexShader: `attribute float along; attribute float seed; varying float u; varying float s;
          void main() { u = along; s = seed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float time; uniform float power; uniform vec3 colour; varying float u; varying float s;
          void main() {
            float streak = pow(fract(u * 0.9 - time + s), 2.5);
            // Switching on, the air grows out of the vent; switching off, it thins away.
            float body = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.35, 1.0, u)) * step(u, power * 1.05);
            gl_FragColor = vec4(mix(colour, vec3(1.0), streak * 0.25), body * power * (0.22 + 0.7 * streak));
          }`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [],
  );
  const wanted = useMemo(() => new THREE.Color(airColour[device.state.mode ?? ""] ?? "#b9c6de"), [device.state.mode]);
  useAmbient(on);
  useFrame(({ invalidate }, delta) => {
    const { time, power, colour } = air.uniforms;
    const step = easeStep(delta, 3.2);
    const gap = (on ? 1 : 0) - power.value;
    power.value += Math.abs(gap) < 0.005 ? gap : gap * step;
    colour.value.lerp(wanted, step);
    if (!calm.matches) time.value += Math.min(delta, 0.05) * (fanPace[device.state.fan ?? ""] ?? 0.6);
    if (flap.current) flap.current.rotation.x = 0.15 + power.value * 0.8;
    if (Math.abs(gap) >= 0.005) invalidate();
  });
  return (
    <group>
      <mesh material={materials.white} castShadow>
        <boxGeometry args={[1, 0.3, 0.22]} />
      </mesh>
      <mesh ref={flap} material={materials.steel} position={[0, -0.135, 0.09]}>
        <boxGeometry args={[0.9, 0.012, 0.08]} />
      </mesh>
      <mesh material={on ? screenOn : materials.steel} position={[0.36, 0.02, 0.112]}>
        <boxGeometry args={[0.12, 0.04, 0.005]} />
      </mesh>
      <mesh geometry={ribbons} material={air} raycast={() => null} />
    </group>
  );
}

function Plugged({ device }: { device: SwitchDevice }) {
  const on = device.available && device.state.on;
  if (device.look === "tv")
    return (
      <group>
        <mesh material={materials.dark} castShadow>
          <boxGeometry args={[1.15, 0.66, 0.05]} />
        </mesh>
        <mesh material={on ? screenOn : materials.dark} position-z={0.027}>
          <boxGeometry args={[1.1, 0.61, 0.005]} />
        </mesh>
      </group>
    );
  if (device.look === "heater")
    return (
      <group>
        <mesh material={materials.white} rotation-z={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.19, 0.19, 0.6, 28]} />
        </mesh>
        <mesh material={on ? ledOn : materials.steel} position={[0.18, -0.02, 0.19]}>
          <sphereGeometry args={[0.035, 12, 8]} />
        </mesh>
      </group>
    );
  return (
    <mesh material={on ? ledOn : materials.white}>
      <boxGeometry args={[0.12, 0.12, 0.06]} />
    </mesh>
  );
}

export function Devices({ devices, rooms, furniture }: { devices: Device[]; rooms: Room[]; furniture: Furniture[] }) {
  // A TV unit comes with its TV, so the sample TV plug is then only a plug.
  const hasTv = (d: Device) =>
    rooms.some(({ id, bounds: [x0, z0, x1, z1] }) => id === d.room && furniture.some((f) => f.type === "tvunit" && f.at[0] > x0 && f.at[0] < x1 && f.at[1] > z0 && f.at[1] < z1));
  const lights = devices.filter((d) => d.kind === "light");
  placeLamps(lights, rooms);
  useFrame(({ invalidate }, delta) => {
    if (fadeLamps(lights, 0.9 + 2.7 * sky.night, easeStep(delta, 6.5))) invalidate();
  });
  const tap = (device: Device) => (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    e.stopPropagation();
    if (!endedHold()) tapInHouse(device);
  };
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const press = (device: Device) => (e: ThreeEvent<PointerEvent>) => {
    if (device.kind !== "light") return;
    e.stopPropagation();
    // While a lamp is held the house must not turn with the finger.
    const still = (on: boolean) => () => controls && (controls.enabled = !on);
    pressLight(device, e.nativeEvent, still(true), still(false));
  };
  return devices.map((d) => (
    <group key={d.id} position={[d.place[0], d.place[1], d.place[2]]} rotation-y={((d.place[3] ?? 0) * Math.PI) / 180} onClick={tap(d)} onPointerDown={press(d)}>
      {d.kind === "light" && <Lamp index={lights.indexOf(d)} />}
      {d.kind === "fan" && <CeilingFan device={d} />}
      {d.kind === "ac" && <AirConditioner device={d} />}
      {d.kind === "switch" && <Plugged device={d.look === "tv" && hasTv(d) ? { ...d, look: null } : d} />}
      {/* A finger is bigger than a lamp, so the tappable area is too. */}
      <mesh>
        <sphereGeometry args={[d.kind === "light" ? 0.5 : 0.36, 8, 6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
    </group>
  ));
}
