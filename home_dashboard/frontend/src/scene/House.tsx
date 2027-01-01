import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useStore } from "../store";
import type { Furniture, House as HouseData, Room, Wall } from "../types";
import { easeStep } from "./ambient";
import { floors, materials, roundedBox, softSpot, type MaterialName } from "./lighting";

const FULL = 2.5; // wall height, in metres
const INNER = 1.15; // inner walls, low enough to look over
const CUT = 0.1; // outer walls that would block the view
const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 28);
const ball = new THREE.IcosahedronGeometry(0.5, 2);
const wallFaces = [materials.plaster, materials.plaster, materials.cut, materials.plaster, materials.plaster, materials.plaster];

type Piece = { x: number; length: number; bottom: number; top: number; glass?: boolean; frame?: boolean };

function piecesOf(wall: Wall, length: number, thickness: number): Piece[] {
  const pieces: Piece[] = [];
  let cursor = -thickness / 2; // run past both ends so corners close
  for (const o of [...wall.openings].sort((a, b) => a.at - b.at)) {
    const start = o.at - o.width / 2;
    pieces.push({ x: (cursor + start) / 2, length: start - cursor, bottom: 0, top: FULL });
    cursor = o.at + o.width / 2;
    if (o.type === "gap") continue;
    const sill = o.type === "window" ? (o.sill ?? 0.85) : 0;
    if (sill) pieces.push({ x: o.at, length: o.width, bottom: 0, top: sill });
    if (o.type !== "door") pieces.push({ x: o.at, length: o.width, bottom: sill, top: 2.1, glass: true });
    if (o.type !== "door") {
      const bar = 0.05;
      for (const x of [o.at - o.width / 2 + bar / 2, o.at, o.at + o.width / 2 - bar / 2])
        pieces.push({ x, length: bar, bottom: sill, top: 2.1, frame: true });
      for (const y of [sill, 2.1 - bar]) pieces.push({ x: o.at, length: o.width, bottom: y, top: y + bar, frame: true });
    }
    pieces.push({ x: o.at, length: o.width, bottom: 2.1, top: FULL });
  }
  const end = length + thickness / 2;
  pieces.push({ x: (cursor + end) / 2, length: end - cursor, bottom: 0, top: FULL });
  return pieces;
}

function WallMesh({ wall }: { wall: Wall }) {
  const group = useRef<THREE.Group>(null);
  const height = useRef(wall.outward ? CUT : INNER);
  const thickness = wall.outward ? 0.2 : 0.12;
  const dx = wall.to[0] - wall.from[0];
  const dz = wall.to[1] - wall.from[1];
  const pieces = useMemo(() => piecesOf(wall, Math.hypot(dx, dz), thickness), [wall, dx, dz, thickness]);

  useFrame(({ camera, controls, invalidate }, delta) => {
    // Outer walls on the far side stand at full height; the near ones are cut down.
    let target = wall.outward ? CUT : INNER;
    if (wall.outward) {
      const centre = (controls as unknown as { target?: THREE.Vector3 } | null)?.target;
      const x = camera.position.x - (centre?.x ?? 0);
      const y = camera.position.y;
      const z = camera.position.z - (centre?.z ?? 0);
      const facing = (x * wall.outward[0] + z * wall.outward[1]) / Math.hypot(x, y, z);
      if (facing < -0.12) target = FULL;
    }
    const gap = target - height.current;
    if (Math.abs(gap) > 0.004) {
      height.current += gap * easeStep(delta, 9);
      invalidate();
    } else height.current = target;
    group.current?.children.forEach((mesh, i) => {
      const { bottom, top } = pieces[i];
      const tall = Math.min(top, height.current) - bottom;
      mesh.visible = tall > 0.005;
      mesh.scale.y = Math.max(tall, 0.005);
      mesh.position.y = bottom + tall / 2;
    });
  });

  return (
    <group ref={group} position={[wall.from[0], 0, wall.from[1]]} rotation-y={-Math.atan2(dz, dx)}>
      {pieces.map((p, i) => (
        <mesh
          key={i}
          geometry={box}
          material={p.glass ? materials.glass : p.frame ? materials.frame : wallFaces}
          position-x={p.x}
          scale={[p.length, 1, p.glass ? 0.03 : p.frame ? thickness * 0.5 : thickness]}
          castShadow={!p.glass}
          receiveShadow={!p.glass}
        />
      ))}
    </group>
  );
}

/** A low tiled kerb with glass and steel on it. */
function Rail({ wall }: { wall: Wall }) {
  const dx = wall.to[0] - wall.from[0];
  const dz = wall.to[1] - wall.from[1];
  const length = Math.hypot(dx, dz);
  const spans = useMemo(() => {
    // A door or a gap in the wall is an opening in the railing too.
    const found: [number, number][] = [];
    let start = 0;
    for (const o of [...wall.openings].filter((o) => o.type !== "window").sort((a, b) => a.at - b.at)) {
      if (o.at - o.width / 2 - start > 0.1) found.push([start, o.at - o.width / 2]);
      start = o.at + o.width / 2;
    }
    if (length - start > 0.1) found.push([start, length]);
    return found;
  }, [wall, length]);
  return (
    <group position={[wall.from[0], 0, wall.from[1]]} rotation-y={-Math.atan2(dz, dx)}>
      {spans.map(([from, to]) => {
        const long = to - from;
        const middle = (from + to) / 2;
        const posts = Math.max(1, Math.round(long / 1.25));
        return (
          <group key={from}>
            <mesh geometry={box} material={materials.kerb} position={[middle, 0.09, 0]} scale={[long + 0.1, 0.18, 0.12]} castShadow receiveShadow />
            <mesh geometry={box} material={materials.pane} position={[middle, 0.58, 0]} scale={[long, 0.72, 0.015]} />
            <mesh geometry={box} material={materials.steel} position={[middle, 1.0, 0]} scale={[long + 0.05, 0.05, 0.07]} castShadow />
            {[0.4, 0.6, 0.8].map((y) => <mesh key={y} geometry={box} material={materials.steel} position={[middle, y, 0.03]} scale={[long, 0.018, 0.018]} />)}
            {Array.from({ length: posts + 1 }, (_, i) => (
              <mesh key={i} geometry={box} material={materials.steel} position={[from + (long * i) / posts, 0.58, 0]} scale={[0.045, 0.84, 0.045]} castShadow />
            ))}
          </group>
        );
      })}
    </group>
  );
}

type Part = [
  shape: "box" | "soft" | "round" | "ball",
  material: MaterialName,
  at: [number, number, number],
  size: [number, number, number],
];

/** Sofas and beds come in a few colours. */
const tones: Record<string, [MaterialName, MaterialName]> = {
  blue: ["cloth", "clothDark"], maroon: ["maroon", "maroonDark"], brown: ["brown", "brownDark"], grey: ["grey", "greyDark"], cream: ["cream", "creamDark"],
};

function partsOf({ type, size: [w, d], height, tone }: Furniture): Part[] {
  const [cloth, clothDark] = tones[tone ?? "blue"] ?? tones.blue;
  const legs = (h: number, material: MaterialName): Part[] =>
    [-1, 1].flatMap((sx) => [-1, 1].map((sz): Part => ["box", material, [sx * (w / 2 - 0.05), h / 2, sz * (d / 2 - 0.05)], [0.045, h, 0.045]]));
  switch (type) {
    case "rug":
      return [["box", "rug", [0, 0.012, 0], [w, 0.024, d]]];
    case "sofa":
      return [
        ["soft", clothDark, [0, 0.2, 0], [w, 0.28, d]],
        ...[-1, 1].map((s): Part => ["soft", cloth, [(s * (w - 0.4)) / 4, 0.4, 0.07], [(w - 0.42) / 2, 0.18, d - 0.2]]),
        ...[-1, 1].map((s): Part => ["soft", cloth, [(s * (w - 0.4)) / 4, 0.62, -d / 2 + 0.17], [(w - 0.42) / 2, 0.42, 0.26]]),
        ["soft", clothDark, [-w / 2 + 0.11, 0.38, 0], [0.22, 0.46, d]],
        ["soft", clothDark, [w / 2 - 0.11, 0.38, 0], [0.22, 0.46, d]],
        ["soft", "linen", [-w / 2 + 0.42, 0.62, 0.02], [0.36, 0.34, 0.14]],
      ];
    case "armchair": {
      const [leather, leatherDark]: [MaterialName, MaterialName] = tone ? [cloth, clothDark] : ["leather", "leatherDark"];
      return [
        ["soft", leatherDark, [0, 0.24, 0], [w, 0.24, d]],
        ["soft", leather, [0, 0.4, 0.06], [w - 0.34, 0.17, d - 0.2]],
        ["soft", leather, [0, 0.58, -d / 2 + 0.13], [w - 0.1, 0.62, 0.24]],
        ["soft", leather, [-w / 2 + 0.1, 0.42, 0.04], [0.2, 0.36, d - 0.1]],
        ["soft", leather, [w / 2 - 0.1, 0.42, 0.04], [0.2, 0.36, d - 0.1]],
        ["soft", "linen", [0, 0.62, -0.06], [0.38, 0.34, 0.14]],
        ...legs(0.13, "darkWood"),
      ];
    }
    case "table":
      return [
        ["box", "wood", [0, height! - 0.03, 0], [w, 0.06, d]],
        ...legs(height! - 0.06, "wood"),
        ["box", "navy", [-w * 0.2, height! + 0.02, 0.03], [0.24, 0.04, 0.17]],
        ["box", "leather", [-w * 0.2, height! + 0.055, 0.03], [0.2, 0.03, 0.15]],
        ["round", "white", [w * 0.2, height! + 0.045, -0.04], [0.09, 0.09, 0.09]],
      ];
    case "sidetable":
      return [["box", "wood", [0, 0.26, 0], [w, 0.4, d]], ["box", "darkWood", [0, 0.26, d / 2 + 0.004], [w - 0.08, 0.02, 0.01]]];
    case "cabinet":
      return [
        ["box", "darkWood", [0, height! / 2 + 0.04, 0], [w, height! - 0.08, d]],
        ...[-1, 0, 1].map((i): Part => ["box", "wood", [(i * w) / 3, height! / 2 + 0.04, d / 2 + 0.004], [w / 3 - 0.03, height! - 0.14, 0.012]]),
      ];
    case "chair":
      return [["soft", "counter", [0, 0.45, 0], [w, 0.07, d]], ["soft", "counter", [0, 0.72, -d / 2 + 0.04], [w, 0.42, 0.06]], ...legs(0.42, "darkWood")];
    case "plant":
      return [
        ["round", "pot", [0, 0.15, 0], [w * 0.66, 0.3, d * 0.66]],
        ["ball", "leaf", [0, 0.52, 0], [w, 0.5, d]],
        ["ball", "leaf", [w * 0.22, 0.72, d * 0.1], [w * 0.62, 0.42, d * 0.62]],
        ["ball", "leaf", [-w * 0.2, 0.8, -d * 0.08], [w * 0.56, 0.46, d * 0.56]],
      ];
    case "counter":
      return [["box", "counter", [0, 0.43, 0], [w, 0.86, d]], ["box", "white", [0, 0.885, 0], [w + 0.03, 0.05, d + 0.03]]];
    case "fridge":
      return [
        ["soft", "steel", [0, 0.88, 0], [w, 1.76, d]],
        ["box", "dark", [0, 1.12, d / 2 + 0.002], [w - 0.02, 0.012, 0.01]],
        ["box", "dark", [w / 2 - 0.07, 1.36, d / 2 + 0.02], [0.025, 0.34, 0.03]],
        ["box", "dark", [w / 2 - 0.07, 0.82, d / 2 + 0.02], [0.025, 0.42, 0.03]],
      ];
    case "toilet":
      return [["round", "white", [0, 0.2, 0.1], [w, 0.4, d * 0.72]], ["round", "steel", [0, 0.405, 0.1], [w * 0.7, 0.02, d * 0.5]], ["soft", "white", [0, 0.42, -d / 2 + 0.1], [w, 0.84, 0.2]]];
    case "basin":
      return [["box", "wood", [0, 0.38, 0], [w, 0.72, d]], ["soft", "white", [0, 0.79, 0], [w + 0.04, 0.12, d + 0.04]], ["round", "steel", [0, 0.853, 0], [w * 0.62, 0.01, d * 0.5]]];
    case "shower":
      return [
        ["box", "white", [0, 0.05, 0], [w, 0.1, d]],
        ["round", "steel", [0, 0.103, 0], [0.12, 0.01, 0.12]],
        ["box", "glass", [-w / 2, 0.95, 0], [0.02, 1.7, d]],
        ["box", "steel", [w / 2 - 0.05, 1.1, 0], [0.03, 1.9, 0.03]],
        ["round", "steel", [w / 2 - 0.2, 2.02, 0], [0.24, 0.03, 0.24]],
      ];
    case "wardrobe":
      return [
        ["box", "wood", [0, 0.55, 0], [w, 1.1, d]],
        ...[-1, 1].map((s): Part => ["box", "darkWood", [s * 0.05, 0.6, d / 2 + 0.01], [0.02, 0.4, 0.02]]),
        ["box", "navy", [-w * 0.28, 1.13, 0], [0.3, 0.06, 0.22]],
        ["ball", "leaf", [w * 0.32, 1.3, 0], [0.34, 0.34, 0.34]],
        ["round", "white", [w * 0.32, 1.15, 0], [0.18, 0.12, 0.18]],
      ];
    case "bed":
      return [
        ["soft", clothDark, [0, 0.17, 0], [w, 0.24, d]],
        ["soft", "linen", [0, 0.37, 0], [w - 0.08, 0.24, d - 0.08]],
        ["soft", tone ? cloth : "navy", [0, 0.43, d * 0.15], [w + 0.03, 0.2, d * 0.66]],
        ["soft", cloth, [0, 0.46, -d * 0.13], [w + 0.05, 0.17, 0.26]],
        ...[-1.5, -0.5, 0.5, 1.5].map((i): Part => ["soft", clothDark, [(i * w) / 4, 0.62, -d / 2 + 0.05], [w / 4 - 0.01, 0.8, 0.14]]),
        ["soft", "white", [-w * 0.24, 0.58, -d / 2 + 0.36], [w * 0.4, 0.17, 0.42]],
        ["soft", "white", [w * 0.24, 0.58, -d / 2 + 0.36], [w * 0.4, 0.17, 0.42]],
      ];
    case "cornersofa": {
      // One side along the back, the other forward along the left.
      const deep = Math.min(0.9, d * 0.6, w * 0.6);
      return [
        ["soft", clothDark, [0, 0.2, -d / 2 + deep / 2], [w, 0.28, deep]],
        ["soft", clothDark, [-w / 2 + deep / 2, 0.2, deep / 2], [deep, 0.28, d - deep]],
        ...[0, 1].map((i): Part => ["soft", cloth, [-w / 2 + deep + ((w - deep - 0.2) * (i + 0.5)) / 2, 0.4, -d / 2 + deep / 2 + 0.08], [(w - deep - 0.24) / 2, 0.18, deep - 0.2]]),
        ["soft", cloth, [-w / 2 + deep / 2 + 0.08, 0.4, -d / 2 + deep / 2 + 0.08], [deep - 0.18, 0.18, deep - 0.18]],
        ["soft", cloth, [-w / 2 + deep / 2 + 0.08, 0.4, (deep - 0.2) / 2], [deep - 0.18, 0.18, d - deep - 0.24]],
        ["soft", cloth, [0, 0.62, -d / 2 + 0.14], [w, 0.5, 0.26]],
        ["soft", cloth, [-w / 2 + 0.14, 0.62, 0], [0.26, 0.5, d]],
        ["soft", clothDark, [w / 2 - 0.1, 0.38, -d / 2 + deep / 2], [0.2, 0.46, deep]],
        ["soft", clothDark, [-w / 2 + deep / 2, 0.38, d / 2 - 0.1], [deep, 0.46, 0.2]],
      ];
    }
    case "tvunit":
      return [
        ["box", "darkWood", [0, 0.24, 0], [w, 0.36, d]],
        ["box", "wood", [0, 0.44, 0], [w + 0.03, 0.04, d + 0.03]],
        ...[-1, 0, 1].map((i): Part => ["box", "wood", [(i * w) / 3, 0.24, d / 2 + 0.004], [w / 3 - 0.03, 0.28, 0.012]]),
        ["box", "screen", [0, 0.92, -d / 2 + 0.1], [Math.min(1.45, w * 0.75), 0.8, 0.05]],
        ["box", "dark", [0, 0.49, -d / 2 + 0.12], [0.4, 0.06, 0.16]],
      ];
    case "dining": {
      const long = w >= d;
      const seats = Math.max(1, Math.floor(((long ? w : d) - 0.2) / 0.6));
      const [tw, td] = long ? [w, d * 0.58] : [w * 0.58, d];
      const chairs = [-1, 1].flatMap((side) =>
        Array.from({ length: seats }, (_, i): Part[] => {
          const along = ((i + 0.5) / seats - 0.5) * ((long ? w : d) - 0.15);
          const at = (out: number, y: number): [number, number, number] => (long ? [along, y, side * out] : [side * out, y, along]);
          const half = (long ? d : w) / 2;
          return [
            ["soft", "cream", at(half - 0.2, 0.45), [0.4, 0.07, 0.4]],
            ["soft", "darkWood", at(half - 0.03, 0.7), long ? [0.4, 0.55, 0.05] : [0.05, 0.55, 0.4]],
            ["box", "darkWood", at(half - 0.2, 0.21), [0.34, 0.42, 0.34]],
          ];
        }).flat(),
      );
      return [
        ["box", "darkWood", [0, 0.73, 0], [tw, 0.06, td]],
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sz): Part => ["box", "darkWood", [sx * (tw / 2 - 0.07), 0.35, sz * (td / 2 - 0.07)], [0.07, 0.7, 0.07]])),
        ["round", "steel", [0, 0.79, 0], [0.26, 0.06, 0.26]],
        ...chairs,
      ];
    }
    case "desk":
      return [
        ["box", "wood", [0, 0.72, 0], [w, 0.05, d]],
        ["box", "darkWood", [-w / 2 + 0.2, 0.35, 0], [0.36, 0.7, d - 0.06]],
        ["box", "darkWood", [w / 2 - 0.03, 0.35, 0], [0.05, 0.7, d - 0.06]],
        ["box", "screen", [0, 1.0, -d / 2 + 0.14], [0.62, 0.36, 0.03]],
        ["box", "dark", [0, 0.79, -d / 2 + 0.14], [0.06, 0.1, 0.06]],
        ["box", "dark", [0, 0.755, 0.05], [0.44, 0.02, 0.15]],
        ["box", "dark", [w / 2 - 0.2, 0.94, -d / 2 + 0.26], [0.2, 0.4, 0.38]],
      ];
    case "officechair":
      return [
        ["round", "dark", [0, 0.05, 0], [w * 0.95, 0.05, d * 0.95]],
        ["round", "steel", [0, 0.24, 0], [0.06, 0.36, 0.06]],
        ["soft", "counter", [0, 0.46, 0], [w * 0.84, 0.09, d * 0.84]],
        ["soft", "counter", [0, 0.84, -d / 2 + 0.07], [w * 0.76, 0.66, 0.07]],
      ];
    case "display":
      return [
        ["box", "darkWood", [0, 0.28, 0], [w, 0.56, d]],
        ["box", "darkWood", [0, 1.15, -d / 2 + 0.03], [w, 1.2, 0.05]],
        ...[-1, 1].map((i): Part => ["box", "darkWood", [i * (w / 2 - 0.03), 1.15, 0], [0.06, 1.2, d]]),
        ...[0.95, 1.35].map((y): Part => ["box", "wood", [0, y, 0], [w - 0.1, 0.03, d - 0.06]]),
        ["box", "darkWood", [0, 1.78, 0], [w + 0.04, 0.07, d + 0.03]],
        ...[-0.3, 0, 0.3].map((i): Part => ["ball", i ? "leather" : "white", [i * w, 1.06, 0.02], [0.15, 0.19, 0.15]]),
        ...[-0.2, 0.2].map((i): Part => ["round", i > 0 ? "steel" : "navy", [i * w, 0.65, 0.02], [0.14, 0.18, 0.14]]),
        ["box", "pane", [0, 1.15, d / 2], [w - 0.1, 1.2, 0.015]],
      ];
    case "shoes":
      return [
        ["box", "wood", [0, height! / 2, 0], [w, height!, d]],
        ["box", "darkWood", [0, height! / 2, d / 2 + 0.004], [0.015, height! - 0.08, 0.01]],
        ...[-0.3, 0.05, 0.33].flatMap((i): Part[] => [
          ["round", "pot", [i * w, height! + 0.09, 0], [0.17, 0.18, 0.17]],
          ["ball", "leaf", [i * w, height! + 0.28, 0], [0.26, 0.28, 0.26]],
        ]),
      ];
    case "island":
      return [
        ["box", "counter", [0, 0.44, -0.06], [w - 0.1, 0.88, d - 0.2]],
        ["box", "white", [0, 0.91, 0], [w, 0.07, d]],
        ["box", "white", [-w / 2 + 0.035, 0.44, 0], [0.07, 0.88, d]],
        ["round", "white", [w * 0.25, 1.05, 0], [0.12, 0.24, 0.12]],
        ["ball", "maroon", [w * 0.25, 1.25, 0], [0.26, 0.22, 0.26]],
      ];
    case "washer":
      return [["soft", "white", [0, 0.43, 0], [w, 0.86, d]], ["box", "steel", [0, 0.76, d / 2 + 0.004], [w - 0.06, 0.1, 0.012]], ["ball", "dark", [0, 0.4, d / 2 - 0.06], [w * 0.56, w * 0.56, 0.16]]];
    case "swing":
      return [
        ["round", "dark", [0, 0.03, 0], [w * 0.9, 0.05, d * 0.9]],
        ["box", "dark", [0, 1.0, -d / 2 + 0.07], [0.06, 1.95, 0.06]],
        ["box", "dark", [0, 1.95, -d / 4 + 0.06], [0.06, 0.06, d / 2]],
        ["box", "dark", [0, 1.75, 0.06], [0.02, 0.4, 0.02]],
        ["soft", "counter", [0, 1.02, -0.2], [w * 0.62, 1.1, 0.08]],
        ["ball", "counter", [0, 0.52, 0.08], [w * 0.76, 0.3, d * 0.7]],
        ["soft", "grey", [0, 0.62, 0.1], [w * 0.6, 0.15, d * 0.52]],
      ];
    case "lift":
      return [
        ["box", "dark", [0, 1.05, -0.02], [w, 2.1, d * 0.7]],
        ...[-1, 1].map((i): Part => ["box", "steel", [(i * (w - 0.16)) / 4, 1.0, d / 2 - 0.03], [(w - 0.16) / 2 - 0.012, 1.98, 0.04]]),
        ["box", "wood", [w / 2 - 0.05, 1.12, d / 2 - 0.01], [0.04, 0.1, 0.02]],
      ];
    default:
      return [["soft", "linen", [0, (height ?? 0.5) / 2, 0], [w, height ?? 0.5, d]]];
  }
}

const underneath = new THREE.MeshBasicMaterial({ map: softSpot, color: "#05060f", transparent: true, opacity: 0.55, depthWrite: false });
const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

function FurnitureItem({ item }: { item: Furniture }) {
  return (
    <group position={[item.at[0], 0, item.at[1]]} rotation-y={((item.turn ?? 0) * Math.PI) / 180}>
      {item.type !== "rug" && (
        <mesh geometry={flat} material={underneath} position-y={0.03} scale={[item.size[0] * 1.55, 1, item.size[1] * 1.55]} />
      )}
      {partsOf(item).map(([shape, material, at, size], i) =>
        shape === "round" || shape === "ball" ? (
          <mesh key={i} geometry={shape === "round" ? cylinder : ball} material={materials[material]} position={at} scale={size} castShadow receiveShadow />
        ) : (
          <mesh key={i} geometry={roundedBox(...size, shape === "soft" ? 0.07 : 0.012)} material={materials[material]} position={at} castShadow={material !== "glass" && material !== "pane"} receiveShadow />
        ),
      )}
    </group>
  );
}

function Floor({ room }: { room: Room }) {
  const [x0, z0, x1, z1] = room.bounds;
  const material = useMemo(() => {
    const { material, metres } = floors[room.floor] ?? floors.wood;
    const m = material();
    m.map!.repeat.set((x1 - x0) / metres, (z1 - z0) / metres);
    return m;
  }, [room.floor, x0, z0, x1, z1]);
  return <mesh geometry={flat} material={material} position={[(x0 + x1) / 2, 0.001, (z0 + z1) / 2]} scale={[x1 - x0, 1, z1 - z0]} receiveShadow />;
}

export function House({ house }: { house: HouseData }) {
  const setView = useStore((s) => s.setView);
  const openRoom = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return; // the end of a drag, not a tap
    e.stopPropagation();
    setView({ kind: "room", id });
  };
  return (
    <group>
      {house.rooms.map((room) => {
        const [x0, z0, x1, z1] = room.bounds;
        return (
          <group key={room.id} onClick={openRoom(room.id)}>
            <Floor room={room} />
            <mesh geometry={roundedBox(x1 - x0 + 0.7, 0.34, z1 - z0 + 0.7, 0.07)} material={materials.slab} position={[(x0 + x1) / 2, -0.18, (z0 + z1) / 2]} castShadow receiveShadow />
          </group>
        );
      })}
      {house.walls.map((w, i) => (w.rail ? <Rail key={i} wall={w} /> : <WallMesh key={i} wall={w} />))}
      {house.furniture.map((f, i) => (
        <FurnitureItem key={i} item={f} />
      ))}
    </group>
  );
}
