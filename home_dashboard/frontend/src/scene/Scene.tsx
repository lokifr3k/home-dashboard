import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { clockHour, moveSky, paintPage, shade, sky, sunHeight } from "../sky";
import { useStore, type View } from "../store";
import type { Device, House as HouseData } from "../types";
import { calm, easeStep } from "./ambient";
import { Devices } from "./Devices";
import { House } from "./House";
import { materials } from "./lighting";
import { PinLayer, PinTracker } from "./Pins";

const FOV = 30;
type Box = [number, number, number, number];
/** Pixels of the screen that the header and the panel cover. */
export type Insets = { top: number; right: number; bottom: number };

function aim(view: View, house: HouseData): { boxes: Box[]; direction: THREE.Vector3; margin: number } {
  const room = view.kind === "room" ? house.rooms.find((r) => r.id === view.id) : undefined;
  const [x, y, z] = view.kind === "plan" ? [0, 1, 0.001] : room ? [0.42, 0.88, 0.9] : [0.55, 0.72, 0.85];
  return {
    boxes: room ? [room.bounds] : house.rooms.map((r) => r.bounds),
    direction: new THREE.Vector3(x, y, z).normalize(),
    margin: room ? 1.08 : view.kind === "plan" ? 1.12 : 1.06,
  };
}

/** Where the camera must stand so that everything is in the frame. */
function frame(view: View, house: HouseData, aspect: number) {
  const { boxes, direction, margin } = aim(view, house);
  const top = 2.2;
  const target = new THREE.Vector3(boxes[0][0], 0.5, boxes[0][1]);
  const forward = direction.clone().negate();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward);
  const tanV = Math.tan((FOV * Math.PI) / 360) / margin;
  const tanH = tanV * aspect;
  const corners = boxes.flatMap(([x0, z0, x1, z1]) =>
    [x0, x1].flatMap((x) => [0, top].flatMap((y) => [z0, z1].map((z) => new THREE.Vector3(x, y, z)))),
  );
  const c = new THREE.Vector3();
  let distance = 0;
  // Perspective makes the near side look bigger, so centre what is seen and measure again.
  for (let pass = 0; pass < 8; pass++) {
    distance = 0;
    for (const corner of corners) {
      c.subVectors(corner, target);
      const depth = c.dot(forward);
      distance = Math.max(distance, Math.abs(c.dot(right)) / tanH - depth, Math.abs(c.dot(up)) / tanV - depth);
    }
    for (const axis of [right, up]) {
      const seen = corners.map((corner) => {
        c.subVectors(corner, target);
        return c.dot(axis) / (distance + c.dot(forward));
      });
      target.addScaledVector(axis, ((Math.min(...seen) + Math.max(...seen)) / 2) * distance);
    }
  }
  return { target, orbit: new THREE.Spherical().setFromVector3(direction.multiplyScalar(distance)) };
}

type Pose = ReturnType<typeof frame>;
const GLIDE = 1.05; // seconds
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

function CameraRig({ house, view, insets }: { house: HouseData; view: View; insets: Insets }) {
  const { camera: anyCamera, size, gl, set, invalidate } = useThree();
  const camera = anyCamera as THREE.PerspectiveCamera;
  const controls = useRef<OrbitControls>(null);
  const glide = useRef<{ from: Pose; to: Pose; turn: number; at: number } | null>(null);
  const shown = useRef<Insets>({ ...insets });
  const arrived = useRef(false);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.minDistance = 3;
    c.maxDistance = 150;
    c.maxPolarAngle = 1.42;
    c.dampingFactor = 0.09;
    c.enableDamping = !calm.matches;
    c.addEventListener("change", () => invalidate());
    c.addEventListener("start", () => (glide.current = null)); // the person's hand wins
    controls.current = c;
    set({ controls: c });
    return () => c.dispose();
  }, [camera, gl, set, invalidate]);

  useEffect(() => {
    const width = Math.max(120, size.width - insets.right);
    const height = Math.max(120, size.height - insets.top - insets.bottom);
    const to = frame(view, house, width / height);
    const c = controls.current!;
    let from: Pose;
    if (arrived.current)
      from = { target: c.target.clone(), orbit: new THREE.Spherical().setFromVector3(camera.position.clone().sub(c.target)) };
    else {
      // Opening shot: come in from further out and a little to the side.
      from = { target: to.target.clone(), orbit: new THREE.Spherical(to.orbit.radius * 1.5, to.orbit.phi * 0.8, to.orbit.theta - 0.7) };
      shown.current = { ...insets };
    }
    const gap = to.orbit.theta - from.orbit.theta;
    glide.current = { from, to, turn: Math.atan2(Math.sin(gap), Math.cos(gap)), at: calm.matches ? 1 : 0 };
    arrived.current = true;
    invalidate();
  }, [view, house, size.width, size.height, insets.top, insets.right, insets.bottom, camera, invalidate]);

  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    const now = shown.current;
    let sliding = false;
    for (const side of ["top", "right", "bottom"] as const) {
      const gap = insets[side] - now[side];
      if (Math.abs(gap) < 0.5 || calm.matches) now[side] = insets[side];
      else {
        now[side] += gap * easeStep(delta, 9);
        sliding = true;
      }
    }
    // The canvas fills the screen; the view is centred in the part that nothing covers.
    camera.setViewOffset(size.width - now.right, size.height - now.top - now.bottom, 0, -now.top, size.width, size.height);

    const g = glide.current;
    if (g) {
      g.at = Math.min(1, g.at + Math.min(delta, 0.05) / GLIDE);
      const t = ease(g.at);
      const orbit = new THREE.Spherical(
        THREE.MathUtils.lerp(g.from.orbit.radius, g.to.orbit.radius, t),
        THREE.MathUtils.lerp(g.from.orbit.phi, g.to.orbit.phi, t),
        g.from.orbit.theta + g.turn * t,
      );
      c.target.lerpVectors(g.from.target, g.to.target, t);
      camera.position.setFromSpherical(orbit).add(c.target);
      if (g.at === 1) glide.current = null;
    }
    c.update();
    if (g || sliding) invalidate();
  });
  return null;
}

const daylight = { night: "#a3abd4", dusk: "#e8b9a6", day: "#ffffff" };
const ground = { night: "#4b4f70", dusk: "#6d5a68", day: "#b7b9c2" };
const sunshine = { night: "#8fa6ff", dusk: "#ffab7a", day: "#fff2dc" };
const glass = { night: "#26367c", dusk: "#c48f9c", day: "#8fc3f5" };
const slab = { night: "#454a72", dusk: "#a79aa6", day: "#e6e2dc" };

function Daylight({ house }: { house: HouseData }) {
  const { x, z, reach } = useMemo(() => {
    const [x0, z0] = [Math.min(...house.rooms.map((r) => r.bounds[0])), Math.min(...house.rooms.map((r) => r.bounds[1]))];
    const [x1, z1] = [Math.max(...house.rooms.map((r) => r.bounds[2])), Math.max(...house.rooms.map((r) => r.bounds[3]))];
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, reach: Math.max(11, Math.hypot(x1 - x0, z1 - z0) / 2 + 3) };
  }, [house]);
  const hour = useStore((s) => s.hour);
  const invalidate = useThree((s) => s.invalidate);
  const fill = useRef<THREE.HemisphereLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const floor = useRef<THREE.ShadowMaterial>(null);
  const aimAt = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(x, 0, z);
    o.updateMatrixWorld();
    return o;
  }, [x, z]);

  useEffect(() => {
    invalidate();
    const timer = setInterval(() => invalidate(), 60_000); // the real sky moves too
    return () => clearInterval(timer);
  }, [hour, invalidate]);

  useFrame((_, delta) => {
    const moving = moveSky(hour ?? clockHour(), calm.matches ? 1 : easeStep(delta, 4));
    paintPage();
    const day = 1 - sky.night;
    shade(daylight, fill.current!.color);
    shade(ground, fill.current!.groundColor);
    fill.current!.intensity = 1.3 + 0.65 * day;
    // By day the sun crosses from east to west; by night the moon stays put.
    const across = THREE.MathUtils.clamp((sky.hour - 12) / 6, -1, 1);
    const low = Math.max(0.35, sunHeight(sky.hour));
    const far = reach / 11;
    sun.current!.position.set(x - (across * 10 * day + 5 * sky.night) * far, (5 + 9 * (sky.night > 0.5 ? 0.9 : low)) * far, z + 10.5 * far);
    shade(sunshine, sun.current!.color);
    sun.current!.intensity = 0.5 + 1.9 * day;
    floor.current!.opacity = 0.34 - 0.18 * day;
    shade(glass, materials.glass.color);
    shade(slab, materials.slab.color);
    if (moving) invalidate();
  });

  return (
    <>
      <hemisphereLight ref={fill} />
      <primitive object={aimAt} />
      <directionalLight
        key={reach} // the shadow camera is set up once
        ref={sun}
        target={aimAt}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-radius={5}
        shadow-camera-left={-reach}
        shadow-camera-right={reach}
        shadow-camera-top={reach}
        shadow-camera-bottom={-reach}
        shadow-camera-far={reach * 4}
      />
      <mesh rotation-x={-Math.PI / 2} position={[x, -0.36, z]} receiveShadow>
        <planeGeometry args={[240, 240]} />
        <shadowMaterial ref={floor} />
      </mesh>
    </>
  );
}

export function Scene({ house, devices, view, insets }: { house: HouseData; devices: Device[]; view: View; insets: Insets }) {
  return (
    <>
      <Canvas shadows="percentage" frameloop="demand" dpr={[1, 2]} gl={{ alpha: true }} camera={{ fov: FOV, near: 0.5, far: 300, manual: true }}>
        <Daylight house={house} />
        <House house={house} />
        <Devices devices={devices} rooms={house.rooms} furniture={house.furniture} />
        <CameraRig house={house} view={view} insets={insets} />
        <PinTracker />
      </Canvas>
      <PinLayer devices={devices} rooms={house.rooms} view={view} />
    </>
  );
}
