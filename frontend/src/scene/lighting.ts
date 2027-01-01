import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Device, Room } from "../types";

/**
 * Lamp light that stays inside its room.
 *
 * Ordinary point lights shine through walls unless each one renders shadows,
 * which is too heavy for a phone. Every material here instead gets a small
 * shader addition: a surface is lit by a lamp only if it lies in the lamp's room.
 */
const MAX_LAMPS = 24;

const uniforms = {
  lampPos: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3()) },
  lampRoom: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4()) },
  lampPower: { value: new Float32Array(MAX_LAMPS) },
};
/** How far each lamp has faded in, 0 to 1. */
const glow = new Float32Array(MAX_LAMPS);
export const lampGlow = (index: number) => glow[index] ?? 0;

export function placeLamps(lights: Device[], rooms: Room[]) {
  lights.slice(0, MAX_LAMPS).forEach((d, i) => {
    uniforms.lampPos.value[i].set(d.place[0], d.place[1], d.place[2]);
    const room = rooms.find((r) => r.id === d.room);
    if (room) uniforms.lampRoom.value[i].set(...room.bounds);
  });
}

function wantedGlow(d: Device | undefined) {
  if (!d || d.kind !== "light" || !d.available || !d.state.on) return 0;
  return d.limits.dim ? 0.18 + 0.82 * ((d.state.brightness ?? 100) / 100) : 1;
}

/** Moves each lamp towards its target. Returns true while something is still changing. */
export function fadeLamps(lights: Device[], strength: number, step: number): boolean {
  let moving = false;
  for (let i = 0; i < MAX_LAMPS; i++) {
    const gap = wantedGlow(lights[i]) - glow[i];
    if (Math.abs(gap) < 0.004) glow[i] += gap;
    else {
      glow[i] += gap * step;
      moving = true;
    }
    uniforms.lampPower.value[i] = glow[i] * strength;
  }
  return moving;
}

export function houseMaterial(params: THREE.MeshStandardMaterialParameters) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...params });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHousePos;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvHousePos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vHousePos;
        uniform vec3 lampPos[${MAX_LAMPS}];
        uniform vec4 lampRoom[${MAX_LAMPS}];
        uniform float lampPower[${MAX_LAMPS}];`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        {
          vec3 houseNormal = inverseTransformDirection(normal, viewMatrix);
          vec2 spot = vHousePos.xz + houseNormal.xz * 0.05;
          for (int i = 0; i < ${MAX_LAMPS}; i++) {
            if (lampPower[i] <= 0.0) continue;
            vec4 room = lampRoom[i];
            if (spot.x < room.x || spot.y < room.y || spot.x > room.z || spot.y > room.w) continue;
            vec3 toLamp = lampPos[i] - vHousePos;
            float d2 = dot(toLamp, toLamp);
            float facing = 0.28 + 0.72 * max(dot(houseNormal, normalize(toLamp)), 0.0);
            // A bright pool near the lamp and a soft fill that reaches the corners.
            float fall = 0.75 / (1.0 + 0.42 * d2) + 0.25 / (1.0 + 0.07 * d2);
            reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.70, 0.42) * lampPower[i] * facing * fall;
          }
        }`,
      );
  };
  return material;
}

function draw(size: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  paint(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The same "random" boards on every load. */
function dice(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

const planks = () =>
  draw(1024, (g) => {
    const roll = dice(7);
    const rows = 8;
    const h = 1024 / rows;
    for (let r = 0; r < rows; r++) {
      const joint = roll() * 1024;
      for (const part of [0, 1]) {
        const tone = 214 + roll() * 41;
        g.fillStyle = `rgb(${tone},${tone * 0.985},${tone * 0.965})`;
        g.fillRect(part ? joint : 0, r * h, part ? 1024 - joint : joint, h);
      }
      g.strokeStyle = "rgba(60,35,15,.05)";
      for (let i = 0; i < 9; i++) {
        const y = r * h + roll() * h;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(300, y + roll() * 14 - 7, 700, y + roll() * 14 - 7, 1024, y);
        g.stroke();
      }
      g.fillStyle = "rgba(50,28,12,.38)";
      g.fillRect(0, r * h, 1024, 3);
      g.fillRect(joint, r * h, 3, h);
    }
  });

const tiles = () =>
  draw(512, (g) => {
    const roll = dice(11);
    for (const x of [0, 256]) for (const y of [0, 256]) {
      const tone = 236 + roll() * 19;
      g.fillStyle = `rgb(${tone},${tone},${tone})`;
      g.fillRect(x, y, 256, 256);
    }
    g.fillStyle = "rgba(70,80,105,.42)";
    for (const at of [0, 256]) {
      g.fillRect(at, 0, 4, 512);
      g.fillRect(0, at, 512, 4);
    }
  });

export const floors: Record<string, { material: () => THREE.MeshStandardMaterial; metres: number }> = {
  wood: { material: () => houseMaterial({ color: "#c99b69", map: planks(), roughness: 0.7 }), metres: 1.9 },
  walnut: { material: () => houseMaterial({ color: "#8a5a3c", map: planks(), roughness: 0.7 }), metres: 1.9 },
  tile: { material: () => houseMaterial({ color: "#c6cad6", map: tiles(), roughness: 0.55 }), metres: 1.2 },
  wet: { material: () => houseMaterial({ color: "#a9b6cb", map: tiles(), roughness: 0.45 }), metres: 0.9 },
  stone: { material: () => houseMaterial({ color: "#a4a7b3", map: tiles(), roughness: 0.8 }), metres: 1.4 },
};

const rugLines = () =>
  draw(256, (g) => {
    g.fillStyle = "#343f6b";
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#d9d3c6";
    g.lineWidth = 2.5;
    g.strokeRect(14, 14, 228, 228);
    for (let i = 1; i < 6; i++) {
      g.beginPath();
      g.moveTo(14 + i * 38, 30);
      g.lineTo(14 + i * 38, 226);
      g.stroke();
    }
  });

export const materials = {
  plaster: houseMaterial({ color: "#e9e4de" }),
  cut: new THREE.MeshStandardMaterial({ color: "#232842", roughness: 1 }), // sliced wall tops, as on a drawn plan
  frame: houseMaterial({ color: "#1d2136", roughness: 0.6 }),
  glass: new THREE.MeshBasicMaterial({ color: "#3a56a8", transparent: true, opacity: 0.8 }), // shows the sky colour
  rail: houseMaterial({ color: "#232842", roughness: 0.6 }),
  slab: new THREE.MeshStandardMaterial({ color: "#d9d5cf", roughness: 0.9 }),
  wood: houseMaterial({ color: "#b98552", roughness: 0.7 }),
  darkWood: houseMaterial({ color: "#6d4630", roughness: 0.7 }),
  linen: houseMaterial({ color: "#f3efe9" }),
  cloth: houseMaterial({ color: "#7d86ad" }),
  clothDark: houseMaterial({ color: "#68719a" }),
  navy: houseMaterial({ color: "#3f4f94" }),
  leather: houseMaterial({ color: "#c8703a", roughness: 0.65 }),
  leatherDark: houseMaterial({ color: "#ad5c2d", roughness: 0.65 }),
  rug: houseMaterial({ map: rugLines() }),
  white: houseMaterial({ color: "#f6f6f8", roughness: 0.45 }),
  counter: houseMaterial({ color: "#2a2f45", roughness: 0.6 }),
  steel: houseMaterial({ color: "#a3a9b8", roughness: 0.4 }),
  dark: houseMaterial({ color: "#1b1e2b", roughness: 0.4 }),
  leaf: houseMaterial({ color: "#3f8a54" }),
  pot: houseMaterial({ color: "#b0603c" }),
};
export type MaterialName = keyof typeof materials;

/** A soft round spot: white in the middle, nothing at the edge. */
export const softSpot = draw(128, (g) => {
  const fade = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.35, "rgba(255,255,255,.38)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, 128, 128);
});

const rounded = new Map<string, THREE.BufferGeometry>();
export function roundedBox(w: number, h: number, d: number, radius: number) {
  const r = Math.min(radius, w / 2.1, h / 2.1, d / 2.1);
  const key = [w, h, d, r].map((n) => n.toFixed(3)).join();
  if (!rounded.has(key)) rounded.set(key, new RoundedBoxGeometry(w, h, d, 3, r));
  return rounded.get(key)!;
}
