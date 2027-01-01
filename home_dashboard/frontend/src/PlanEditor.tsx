import { Armchair, Check, DoorOpen, FileUp, ImagePlus, Maximize, PenLine, RotateCw, Ruler, Trash2, Undo2, X as Close } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Press, type ReactNode } from "react";
import { DeviceIcon } from "./icons";
import { call } from "./Setup";
import type { Device } from "./types";

type Side = "n" | "s" | "w" | "e";
type OpeningType = "door" | "window" | "glass" | "gap";
type PlanOpening = { type: OpeningType; side: Side; at: number; width: number };
type RoomType = "living" | "bedroom" | "kitchen" | "bathroom" | "dining" | "office" | "store" | "lift" | "balcony" | "other";
type Box = [number, number, number, number];
type PlanRoom = { id: string; name: string; type: RoomType; bounds: Box; furnished: boolean; openings: PlanOpening[]; floor?: string | null; furniture?: Item[] | null; walled?: Side[]; named?: boolean };
/** Furniture is measured from the top left corner of its room, so it moves with it. */
type Item = { type: string; at: [number, number]; size: [number, number]; turn: 0 | 90 | 180 | 270; tone?: string };
type PlanDevice = { id: string; name: string; kind: Device["kind"]; look: string | null; room: string; at: [number, number] };
type Picture = { data: string; at: [number, number]; size: [number, number] };
type Plan = { rooms: PlanRoom[]; picture: Picture | null; places?: Record<string, { room: string; at: [number, number] }> };
type Camera = { x: number; y: number; zoom: number }; // metres at the top left, and pixels per metre
type Picked = { room: string; opening?: number; item?: number; device?: string } | null;
type Tool = "move" | "draw" | "scale" | "furnish";

const roomTypes: [RoomType, string][] = [["living", "Living room"], ["bedroom", "Bedroom"], ["kitchen", "Kitchen"], ["bathroom", "Bathroom"], ["dining", "Dining"], ["balcony", "Balcony"], ["lift", "Lift room"], ["office", "Office"], ["store", "Store room"], ["other", "Hall or other"]];
const openingTypes: [OpeningType, string, number][] = [["door", "Door", 0.9], ["window", "Window", 1.2], ["glass", "Glass door", 1.8], ["gap", "No wall", 1.5]];
const colours: Record<RoomType, string> = { living: "#8a6a4b", bedroom: "#6c4d3f", kitchen: "#5d6784", bathroom: "#4a6c8a", dining: "#6b6f7c", office: "#75664f", store: "#57604f", lift: "#4b5068", balcony: "#8a4f3c", other: "#5f5870" };
const floorNames: [string, string][] = [["marble", "Marble"], ["greystone", "Grey stone"], ["tile", "White tiles"], ["wet", "Blue tiles"], ["terracotta", "Terracotta"], ["stone", "Rough stone"], ["lightwood", "Light wood"], ["wood", "Wood"], ["walnut", "Dark wood"]];
/** Name, usual width and depth in metres, and the rooms it is offered in first. */
const pieces: Record<string, [string, number, number, RoomType[]]> = {
  sofa: ["Sofa", 2.1, 0.85, ["living"]], cornersofa: ["Corner sofa", 2.8, 2.1, ["living"]], armchair: ["Armchair", 0.85, 0.85, ["living", "bedroom"]],
  table: ["Coffee table", 1.1, 0.6, ["living"]], tvunit: ["TV unit", 2.2, 0.45, ["living", "bedroom"]], rug: ["Rug", 2.4, 1.7, ["living", "bedroom"]],
  bed: ["Bed", 1.8, 2.05, ["bedroom"]], sidetable: ["Side table", 0.45, 0.45, ["bedroom"]], wardrobe: ["Wardrobe", 2, 0.58, ["bedroom"]],
  dining: ["Dining table", 1.8, 1.5, ["dining", "kitchen"]], display: ["Display cabinet", 2, 0.45, ["dining"]], counter: ["Counter", 2.4, 0.6, ["kitchen"]],
  island: ["Island", 2, 0.8, ["kitchen"]], fridge: ["Fridge", 0.65, 0.7, ["kitchen"]], washer: ["Washing machine", 0.6, 0.6, ["bathroom", "store", "balcony"]],
  toilet: ["Toilet", 0.4, 0.65, ["bathroom"]], basin: ["Basin", 0.5, 0.42, ["bathroom"]], shower: ["Shower", 0.9, 0.9, ["bathroom"]],
  desk: ["Desk", 1.6, 0.7, ["office", "bedroom"]], officechair: ["Office chair", 0.6, 0.6, ["office"]], lift: ["Lift door", 1.1, 0.14, ["lift"]],
  swing: ["Swing chair", 1.1, 1, ["balcony"]], chair: ["Chair", 0.5, 0.5, ["balcony", "office", "other"]], shoes: ["Shoe cabinet", 1, 0.4, ["balcony", "lift", "other"]],
  cabinet: ["Low cabinet", 1.5, 0.4, ["store", "other"]], plant: ["Plant", 0.45, 0.45, ["balcony", "living", "lift", "other"]],
};
const toned = ["sofa", "cornersofa", "armchair", "bed"];
const toneColours: Record<string, string> = { blue: "#7d86ad", maroon: "#7a2732", brown: "#8a6044", grey: "#8d919c", cream: "#e2d6c1" };
/** How much floor a piece covers as it stands. */
const covers = (i: Item): [number, number] => (i.turn % 180 ? [i.size[1], i.size[0]] : i.size);
const SMALLEST = 0.6;
const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const across = (s: Side) => s === "n" || s === "s";
const sideLength = ([x0, y0, x1, y1]: Box, side: Side) => (across(side) ? x1 - x0 : y1 - y0);
const overlaps = (a: Box, b: Box) => a[0] < b[2] - 0.13 && b[0] < a[2] - 0.13 && a[1] < b[3] - 0.13 && b[1] < a[3] - 0.13;

/** Doors and windows stay on their wall when the room changes size. */
function fit(room: PlanRoom): PlanRoom {
  const [w, h] = [room.bounds[2] - room.bounds[0], room.bounds[3] - room.bounds[1]];
  const inside = (n: number, half: number, size: number) => round(half * 2 >= size ? size / 2 : clamp(n, half, size - half));
  return {
    ...room,
    furniture: room.furniture?.map((i) => ({ ...i, at: [inside(i.at[0], covers(i)[0] / 2, w), inside(i.at[1], covers(i)[1] / 2, h)] as [number, number] })) ?? null,
    openings: room.openings.map((o) => {
      const length = sideLength(room.bounds, o.side);
      const width = round(clamp(o.width, 0.3, length));
      return { ...o, width, at: round(clamp(o.at, width / 2, length - width / 2)) };
    }),
  };
}

/** Where an opening is on the plan: both ends. */
function endsOf({ bounds: [x0, y0, x1, y1] }: PlanRoom, { side, at, width }: PlanOpening): Box {
  if (across(side)) return [x0 + at - width / 2, side === "n" ? y0 : y1, x0 + at + width / 2, side === "n" ? y0 : y1];
  return [side === "w" ? x0 : x1, y0 + at - width / 2, side === "w" ? x0 : x1, y0 + at + width / 2];
}

/** "3.5", "3,5", "11'6" or "11 ft 6 in", in metres. */
function inMetres(text: string): number {
  const feet = /^\s*([\d.]+)\s*(?:'|′|’|ft|feet)\s*(?:([\d.]+)\s*(?:"|″|”|''|in)?)?\s*$/i.exec(text);
  return feet ? Number(feet[1]) * 0.3048 + Number(feet[2] ?? 0) * 0.0254 : Number(text.replace(",", ".").replace(/\s*m$/i, ""));
}

/** A number typed in metres. Waits until the person is done, so "3." on the way to 3.5 changes nothing. */
function Metres({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const n = inMetres(text ?? "");
    if (text !== null && n > 0 && round(n) !== value) onChange(round(n));
    setText(null);
  };
  return (
    <label>
      {label}
      <span className="metres">
        <input aria-label={label} value={text ?? (value ? String(round(value)) : "")} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        m
      </span>
    </label>
  );
}

/** A photo made small enough to keep on the Pi. */
async function shrink(file: Blob, turned = false): Promise<{ data: string; ratio: number }> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.round(image.naturalWidth * scale);
    const h = Math.round(image.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = turned ? [h, w] : [w, h];
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (turned) {
      g.translate(h, 0);
      g.rotate(Math.PI / 2);
    }
    g.drawImage(image, 0, 0, w, h);
    return { data: canvas.toDataURL("image/jpeg", 0.8), ratio: canvas.height / canvas.width };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PlanEditor({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [sample, setSample] = useState<Plan | null>(null);
  const [devices, setDevices] = useState<PlanDevice[]>([]);
  const [past, setPast] = useState<Plan[]>([]);
  const [tool, setTool] = useState<Tool>("move");
  const [picked, setPicked] = useState<Picked>(null);
  const [cam, setCam] = useState<Camera>({ x: -1, y: -1, zoom: 50 });
  const [drawing, setDrawing] = useState<Box | null>(null);
  const [ruler, setRuler] = useState<[number, number][]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const board = useRef<SVGSVGElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const planFile = useRef<HTMLInputElement>(null);
  const fingers = useRef(new Map<number, [number, number]>());
  const drag = useRef<{ id: number; x: number; y: number; cam: Camera; plan: Plan; moved: boolean; update: ((dx: number, dy: number) => void) | null; done?: () => void } | null>(null);
  const pinch = useRef<{ gap: number; middle: [number, number]; cam: Camera } | null>(null);

  useEffect(() => {
    call<{ plan: Plan | null; sample: Plan; devices: PlanDevice[] }>("GET", "api/plan").then(
      (answer) => {
        setSample(answer.sample);
        setDevices(answer.devices);
        // "No furniture" was a tick box in the first version.
        setPlan(answer.plan ? { ...answer.plan, rooms: answer.plan.rooms.map((r) => (r.furnished ? r : { ...r, furnished: true, furniture: [] })) } : { rooms: [], picture: null });
        if (!answer.plan) setTool("draw");
      },
      (e: Error) => setProblem(e.message),
    );
  }, []);

  const showAll = (p: Plan) => {
    const box = board.current!.getBoundingClientRect();
    const all: Box[] = p.rooms.map((r) => r.bounds);
    if (!all.length && p.picture) all.push([...p.picture.at, p.picture.at[0] + p.picture.size[0], p.picture.at[1] + p.picture.size[1]]);
    if (!all.length) all.push([0, 0, 9, 7]);
    const [x0, y0] = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1]))];
    const [x1, y1] = [Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))];
    const zoom = clamp(Math.min((box.width - 70) / (x1 - x0), (box.height - 130) / (y1 - y0)), 6, 110);
    setCam({ zoom, x: (x0 + x1) / 2 - box.width / 2 / zoom, y: (y0 + y1) / 2 - (box.height - 50) / 2 / zoom });
  };
  const loaded = plan !== null;
  useLayoutEffect(() => {
    if (plan) showAll(plan);
  }, [loaded]);

  // The wheel has to be stopped from scrolling the page, which React's own listener can't do.
  useEffect(() => {
    const el = board.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      zoomAt(e.clientX - box.left, e.clientY - box.top, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const zoomAt = (px: number, py: number, by: number) =>
    setCam((c) => {
      const zoom = clamp(c.zoom * by, 6, 400);
      return { zoom, x: c.x + px / c.zoom - px / zoom, y: c.y + py / c.zoom - py / zoom };
    });

  const remember = (p: Plan) => setPast((all) => [...all.slice(-49), p]);
  const change = (next: Plan) => {
    remember(plan!);
    setPlan(next);
    setProblem(null);
  };
  const withRoom = (p: Plan, id: string, edit: (r: PlanRoom) => PlanRoom): Plan => ({ ...p, rooms: p.rooms.map((r) => (r.id === id ? fit(edit(r)) : r)) });

  /** Pulls an edge onto a nearby wall of another room, or else onto 5 cm steps. */
  const snap = (value: number, axis: 0 | 1, others: PlanRoom[], zoom: number) => {
    let best = Math.round(value * 20) / 20;
    let gap = Math.min(0.4, 12 / zoom);
    for (const r of others)
      for (const edge of [r.bounds[axis], r.bounds[axis + 2]])
        if (Math.abs(edge - value) < gap) {
          gap = Math.abs(edge - value);
          best = edge;
        }
    return round(best);
  };
  const snapMove = (low: number, size: number, axis: 0 | 1, others: PlanRoom[], zoom: number) => {
    const a = snap(low, axis, others, zoom);
    const b = round(snap(low + size, axis, others, zoom) - size);
    const onWall = (v: number) => others.some((r) => r.bounds[axis] === round(v) || r.bounds[axis + 2] === round(v));
    if (onWall(a) && onWall(b + size)) return Math.abs(a - low) <= Math.abs(b - low) ? a : b;
    return onWall(b + size) ? b : a;
  };

  const spotOf = (d: PlanDevice, p: Plan): [number, number] => (p.places?.[d.id]?.room === d.room ? p.places[d.id].at : d.at);

  const at = (e: { clientX: number; clientY: number }, c = cam): [number, number] => {
    const box = board.current!.getBoundingClientRect();
    return [c.x + (e.clientX - box.left) / c.zoom, c.y + (e.clientY - box.top) / c.zoom];
  };

  const begin = (e: Press, update: ((dx: number, dy: number) => void) | null, done?: () => void) => {
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, cam, plan: plan!, moved: false, update, done };
  };

  const down = (e: Press<SVGSVGElement>) => {
    if (!plan || e.button > 0) return;
    (document.activeElement as HTMLElement | null)?.blur();
    board.current!.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.current.size === 2) {
      // A second finger means zooming, so take back what the first one started.
      if (drag.current?.moved && drag.current.update) setPlan(drag.current.plan);
      drag.current = null;
      setDrawing(null);
      const [a, b] = [...fingers.current.values()];
      pinch.current = { gap: Math.hypot(a[0] - b[0], a[1] - b[1]), middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], cam };
      return;
    }
    if (fingers.current.size > 2) return;
    const start = at(e);
    const base = plan;
    const { zoom } = cam;

    if (tool === "scale") {
      begin(e, null, () => setRuler((r) => (r.length === 2 ? [start] : [...r, start])));
      return;
    }
    if (tool === "draw") {
      const x = snap(start[0], 0, base.rooms, zoom);
      const y = snap(start[1], 1, base.rooms, zoom);
      let box: Box = [x, y, x, y];
      begin(
        e,
        (dx, dy) => {
          const u = snap(start[0] + dx, 0, base.rooms, zoom);
          const v = snap(start[1] + dy, 1, base.rooms, zoom);
          box = [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)];
          setDrawing(box);
        },
        () => {
          setDrawing(null);
          if (box[2] - box[0] < SMALLEST || box[3] - box[1] < SMALLEST) box = [x, y, round(x + 3), round(y + 3)]; // only a tap
          const room: PlanRoom = { id: `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name: `Room ${base.rooms.length + 1}`, type: "other", bounds: box, furnished: true, openings: [] };
          remember(base);
          setPlan({ ...base, rooms: [...base.rooms, room] });
          setPicked({ room: room.id });
          setTool("move");
          setProblem(null);
        },
      );
      return;
    }

    if (tool === "furnish") {
      const room = base.rooms.find((r) => r.id === picked?.room);
      const hit = (e.target as Element).closest<SVGElement>("[data-thing]")?.dataset;
      if (!room || !hit) {
        begin(e, null, () => setPicked((p) => p && { room: p.room }));
        return;
      }
      const [w, h] = [room.bounds[2] - room.bounds[0], room.bounds[3] - room.bounds[1]];
      // Close to a wall it goes against the wall, or else it moves in 5 cm steps.
      const settle = (v: number, half: number, size: number) => {
        const near = Math.min(0.25, 12 / zoom);
        if (v - half < near + 0.07) return half + 0.07;
        if (size - v - half < near + 0.07) return size - half - 0.07;
        return Math.round(v * 20) / 20;
      };
      if (hit.thing === "item") {
        const index = Number(hit.index);
        const item = room.furniture![index];
        const [cw, ch] = covers(item);
        setPicked({ room: room.id, item: index });
        begin(e, (dx, dy) =>
          setPlan(withRoom(base, room.id, (r) => ({ ...r, furniture: r.furniture!.map((f, i) => (i === index ? { ...f, at: [settle(item.at[0] + dx, cw / 2, w), settle(item.at[1] + dy, ch / 2, h)] as [number, number] } : f)) }))),
        );
      } else {
        const device = devices.find((d) => d.id === hit.id)!;
        const from = spotOf(device, base);
        setPicked({ room: room.id, device: device.id });
        begin(e, (dx, dy) =>
          setPlan({ ...base, places: { ...base.places, [device.id]: { room: room.id, at: [round(clamp(from[0] + dx, 0.15, w - 0.15)), round(clamp(from[1] + dy, 0.15, h - 0.15))] } } }),
        );
      }
      return;
    }

    const hit = (e.target as Element).closest<SVGElement>("[data-hit]")?.dataset;
    if (!hit) {
      begin(e, null, () => setPicked(null));
      return;
    }
    const room = base.rooms.find((r) => r.id === hit.room)!;
    const others = base.rooms.filter((r) => r !== room);
    const [x0, y0, x1, y1] = room.bounds;
    if (hit.hit === "opening") {
      const index = Number(hit.index);
      const o = room.openings[index];
      setPicked({ room: room.id, opening: index });
      begin(e, (dx, dy) =>
        setPlan(withRoom(base, room.id, (r) => ({ ...r, openings: r.openings.map((p, i) => (i === index ? { ...p, at: Math.round((o.at + (across(o.side) ? dx : dy)) * 20) / 20 } : p)) }))),
      );
    } else if (hit.hit === "edge") {
      const edges = hit.edges!;
      begin(e, (dx, dy) => {
        const b: Box = [...room.bounds];
        if (edges.includes("w")) b[0] = Math.min(snap(x0 + dx, 0, others, zoom), round(x1 - SMALLEST));
        if (edges.includes("e")) b[2] = Math.max(snap(x1 + dx, 0, others, zoom), round(x0 + SMALLEST));
        if (edges.includes("n")) b[1] = Math.min(snap(y0 + dy, 1, others, zoom), round(y1 - SMALLEST));
        if (edges.includes("s")) b[3] = Math.max(snap(y1 + dy, 1, others, zoom), round(y0 + SMALLEST));
        setPlan(withRoom(base, room.id, (r) => ({ ...r, bounds: b })));
      });
    } else {
      // The first touch on a room picks it. Dragging then moves it.
      begin(
        e,
        (dx, dy) => {
          const x = snapMove(x0 + dx, x1 - x0, 0, others, zoom);
          const y = snapMove(y0 + dy, y1 - y0, 1, others, zoom);
          setPicked({ room: room.id });
          setPlan(withRoom(base, room.id, (r) => ({ ...r, bounds: [x, y, round(x + x1 - x0), round(y + y1 - y0)] })));
        },
        () => setPicked({ room: room.id }),
      );
    }
  };

  const move = (e: Press) => {
    if (!fingers.current.has(e.pointerId)) return;
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const p = pinch.current;
    if (p && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()];
      const zoom = clamp((p.cam.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / Math.max(20, p.gap), 6, 400);
      const box = board.current!.getBoundingClientRect();
      const fixed = at({ clientX: p.middle[0], clientY: p.middle[1] }, p.cam);
      setCam({ zoom, x: fixed[0] - ((a[0] + b[0]) / 2 - box.left) / zoom, y: fixed[1] - ((a[1] + b[1]) / 2 - box.top) / zoom });
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    if (d.update) d.update(dx / d.cam.zoom, dy / d.cam.zoom);
    else setCam({ ...d.cam, x: d.cam.x - dx / d.cam.zoom, y: d.cam.y - dy / d.cam.zoom });
  };

  const up = (e: Press) => {
    fingers.current.delete(e.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.type === "pointercancel") {
      setPlan(d.plan);
      setDrawing(null);
    } else if (tool === "draw") d.done!();
    else if (!d.moved) d.done?.();
    else if (d.update) {
      remember(d.plan);
      setProblem(null);
    }
  };

  // On a phone the panel opens over the lower part, so bring the picked room clear of it and of the buttons.
  useLayoutEffect(() => {
    const room = plan?.rooms.find((r) => r.id === picked?.room);
    if (!room || drag.current || tool !== "move") return;
    const { height } = board.current!.getBoundingClientRect();
    const [top, bottom] = [(room.bounds[1] - cam.y) * cam.zoom, (room.bounds[3] - cam.y) * cam.zoom];
    const up = Math.min(bottom - (height - 90), top - 24);
    if (up > 0) setCam({ ...cam, y: cam.y + up / cam.zoom });
  }, [picked?.room, tool]);

  // A room that was never furnished by hand starts with what would be placed for it.
  const furnishing = tool === "furnish" ? plan?.rooms.find((r) => r.id === picked?.room) : undefined;
  const guess = furnishing && !furnishing.furniture ? furnishing.id : null;
  useEffect(() => {
    if (!guess || !plan) return;
    let current = true;
    call<{ furniture: Record<string, Item[]> }>("POST", "api/plan/try", plan).then(
      ({ furniture }) => current && setPlan((p) => p && { ...p, rooms: p.rooms.map((r) => (r.id === guess && !r.furniture ? { ...r, furnished: true, furniture: furniture[guess] } : r)) }),
      (e: Error) => current && setProblem(e.message),
    );
    return () => {
      current = false;
    };
  }, [guess]);

  const furnish = (r: PlanRoom) => {
    setTool("furnish");
    setPicked({ room: r.id });
    const box = board.current!.getBoundingClientRect();
    const [x0, y0, x1, y1] = r.bounds;
    const zoom = clamp(Math.min((box.width - 60) / (x1 - x0), (box.height - 60) / (y1 - y0)), 6, 220);
    setCam({ zoom, x: (x0 + x1) / 2 - box.width / 2 / zoom, y: (y0 + y1) / 2 - box.height / 2 / zoom });
  };

  const openPlan = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      const { plan: opened } = await call<{ plan: Plan }>("POST", "api/plan/try", JSON.parse(await chosen.text()));
      change(opened);
      setTool("move");
      setPicked(null);
      showAll(opened);
    } catch (e) {
      setProblem(e instanceof SyntaxError ? "That file is not a house plan." : (e as Error).message);
    }
  };

  const undo = () => {
    if (!past.length) return;
    setPlan(past[past.length - 1]);
    setPast(past.slice(0, -1));
    setPicked((p) => (tool === "furnish" && p ? { room: p.room } : null));
    setProblem(null);
  };
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await call("PUT", "api/plan", plan);
      onClose();
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };

  const addPicture = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      const { data, ratio } = await shrink(chosen);
      const next = { ...plan!, picture: { data, at: [0, 0], size: [10, 10 * ratio] } as Picture };
      change(next);
      setRuler([]);
      setTool("scale");
      if (!next.rooms.length) showAll(next);
    } catch {
      setProblem("That picture could not be opened. Try a photo or a screenshot.");
    }
  };
  const turnPicture = async () => {
    const p = plan!.picture!;
    const { data } = await shrink(await (await fetch(p.data)).blob(), true);
    change({ ...plan!, picture: { ...p, data, size: [p.size[1], p.size[0]] } });
  };
  const setScale = (real: number) => {
    const [a, b] = ruler;
    const by = real / Math.hypot(a[0] - b[0], a[1] - b[1]);
    const p = plan!.picture!;
    const size = p.size.map((v) => v * by) as [number, number];
    if (!(Math.max(...size) <= 500)) return setProblem("Those two points are too close together. Mark them again.");
    const next: Plan = { ...plan!, picture: { ...p, size, at: [a[0] - (a[0] - p.at[0]) * by, a[1] - (a[1] - p.at[1]) * by] } };
    change(next);
    setRuler([]);
    setTool(next.rooms.length ? "move" : "draw");
    if (!next.rooms.length) showAll(next);
  };

  const room = plan?.rooms.find((r) => r.id === picked?.room);
  const opening = picked?.opening === undefined ? undefined : room?.openings[picked.opening];
  const clashing = new Set((plan?.rooms ?? []).flatMap((a, i) => plan!.rooms.slice(i + 1).flatMap((b) => (overlaps(a.bounds, b.bounds) ? [a.id, b.id] : []))));
  const editRoom = (edit: (r: PlanRoom) => PlanRoom) => change(withRoom(plan!, room!.id, edit));
  const editOpening = (part: Partial<PlanOpening>) => editRoom((r) => ({ ...r, openings: r.openings.map((o, i) => (i === picked!.opening ? { ...o, ...part } : o)) }));
  const addOpening = (type: OpeningType, width: number) => {
    // On the longest wall that still has room for it.
    const sides = (["n", "s", "w", "e"] as Side[]).sort((a, b) => sideLength(room!.bounds, b) - sideLength(room!.bounds, a));
    const used = (s: Side) => room!.openings.filter((o) => o.side === s).length;
    const side = sides.reduce((a, b) => (used(b) < used(a) ? b : a));
    change(withRoom(plan!, room!.id, (r) => ({ ...r, openings: [...r.openings, { type, side, width, at: sideLength(r.bounds, side) / 2 }] })));
    setPicked({ room: room!.id, opening: room!.openings.length });
  };
  const item = picked?.item === undefined ? undefined : room?.furniture?.[picked.item];
  const device = picked?.device ? devices.find((d) => d.id === picked.device) : undefined;
  const editItem = (part: Partial<Item>) => editRoom((r) => ({ ...r, furniture: r.furniture!.map((f, i) => (i === picked!.item ? { ...f, ...part } : f)) }));
  const addItem = (type: string) => {
    const [, w, d] = pieces[type];
    const [x0, y0, x1, y1] = room!.bounds;
    editRoom((r) => ({ ...r, furniture: [...r.furniture!, { type, at: [(x1 - x0) / 2, (y1 - y0) / 2], size: [w, d], turn: 0 }] }));
    setPicked({ room: room!.id, item: room!.furniture!.length });
  };
  const pickType = (type: RoomType) =>
    editRoom((r) => {
      // A name the person has not chosen follows the type.
      const plain = /^(Room|Living room|Bedroom|Kitchen|Bathroom|Balcony|Dining|Lift room|Office|Store room|Hall)( \d+)?$/.test(r.name);
      const base = type === "other" ? "Hall" : roomTypes.find(([t]) => t === type)![1];
      const names = new Set(plan!.rooms.filter((o) => o.id !== r.id).map((o) => o.name));
      let name = base;
      for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
      return { ...r, type, floor: null, furniture: null, furnished: true, name: plain ? name : r.name };
    });

  const X = (v: number) => (v - cam.x) * cam.zoom;
  const Y = (v: number) => (v - cam.y) * cam.zoom;
  const ordered = plan ? [...plan.rooms].sort((a, b) => Number(a.id === picked?.room) - Number(b.id === picked?.room)) : [];
  const dirty = past.length > 0;

  let panel: ReactNode;
  if (!plan) panel = <p>{problem ? "" : "Opening your plan"}</p>;
  else if (tool === "scale")
    panel = (
      <>
        <h2>Set the size of the picture</h2>
        {ruler.length < 2 ? (
          <p>Tap both ends of something you have measured, such as a wall. {ruler.length === 1 ? "Now tap the other end." : ""}</p>
        ) : (
          <Metres label="Real length of that line" value={0} onChange={setScale} />
        )}
        <div className="row">
          <button onClick={turnPicture}><RotateCw size={18} aria-hidden />Turn</button>
          <button onClick={() => { change({ ...plan, picture: null }); setTool(plan.rooms.length ? "move" : "draw"); }}><Trash2 size={18} aria-hidden />Remove picture</button>
          <button onClick={() => { setRuler([]); setTool(plan.rooms.length ? "move" : "draw"); }}>Done</button>
        </div>
      </>
    );
  else if (tool === "draw")
    panel = (
      <>
        <h2>{plan.rooms.length ? "Draw the next room" : "Draw your first room"}</h2>
        <p>Drag from one corner to the opposite one. You can type the exact size afterwards, in metres or as feet like 11'6.</p>
        <div className="row">
          {plan.rooms.length > 0 && <button onClick={() => setTool("move")}>Cancel</button>}
          {!plan.picture && <button onClick={() => file.current!.click()}><ImagePlus size={18} aria-hidden />Trace a picture</button>}
          {!plan.rooms.length && sample && <button onClick={() => { change({ ...sample, picture: plan.picture }); setTool("move"); showAll(sample); }}>Start from the sample house</button>}
          <button onClick={() => planFile.current!.click()}><FileUp size={18} aria-hidden />Open a plan file</button>
        </div>
      </>
    );
  else if (tool === "furnish" && room && (item || device))
    panel = (
      <>
        <h2>{item ? pieces[item.type]?.[0] : device!.name}</h2>
        {item && (
          <div className="fields">
            <Metres label="Width" value={item.size[0]} onChange={(v) => editItem({ size: [clamp(v, 0.1, 10), item.size[1]] })} />
            <Metres label="Depth" value={item.size[1]} onChange={(v) => editItem({ size: [item.size[0], clamp(v, 0.1, 10)] })} />
          </div>
        )}
        {item && toned.includes(item.type) && (
          <div className="row" role="group" aria-label="Colour">
            {Object.entries(toneColours).map(([tone, colour]) => <button key={tone} className="tone" aria-label={tone} title={tone} aria-pressed={item.tone === tone} style={{ background: colour }} onClick={() => editItem({ tone })} />)}
          </div>
        )}
        <p>{item ? "Drag it into place. The thick edge is its back." : device!.kind === "ac" ? "Drag it near a wall. It hangs on the closest one." : "Drag it to where it really is in the room."}</p>
        <div className="row">
          {item && <button onClick={() => editItem({ turn: ((item.turn + 90) % 360) as Item["turn"] })}><RotateCw size={18} aria-hidden />Turn</button>}
          {item && <button onClick={() => { editRoom((r) => ({ ...r, furniture: r.furniture!.filter((_, i) => i !== picked!.item) })); setPicked({ room: room.id }); }}><Trash2 size={18} aria-hidden />Remove</button>}
          <button onClick={() => setPicked({ room: room.id })}>Done</button>
        </div>
      </>
    );
  else if (tool === "furnish" && room)
    panel = (
      <>
        <h2>Add to {room.name}</h2>
        <div className="row pieces">
          {Object.entries(pieces)
            .sort(([, a], [, b]) => Number(b[3].includes(room.type)) - Number(a[3].includes(room.type)))
            .map(([type, [label]]) => <button key={type} disabled={!room.furniture} onClick={() => addItem(type)}>{label}</button>)}
        </div>
        <p>Drag things into place, or tap one to turn it, resize it or take it away.{devices.some((d) => d.room === room.id) ? " You can drag the round lights and devices too." : ""}</p>
        <div className="row">
          <button onClick={() => { setTool("move"); setPicked({ room: room.id }); showAll(plan); }}>Back to the room</button>
          <button disabled={!room.furniture?.length} onClick={() => editRoom((r) => ({ ...r, furniture: [] }))}>Empty the room</button>
        </div>
      </>
    );
  else if (room && opening)
    panel = (
      <>
        <h2>{openingTypes.find(([t]) => t === opening.type)![1]} in {room.name}</h2>
        <div className="fields">
          <label>Kind<select value={opening.type} onChange={(e) => editOpening({ type: e.target.value as OpeningType })}>{openingTypes.map(([t, label]) => <option key={t} value={t}>{label}</option>)}</select></label>
          <Metres label="Width" value={opening.width} onChange={(width) => editOpening({ width })} />
          <label>Wall<select value={opening.side} onChange={(e) => editOpening({ side: e.target.value as Side, at: sideLength(room.bounds, e.target.value as Side) / 2 })}>
            {([["n", "Top"], ["s", "Bottom"], ["w", "Left"], ["e", "Right"]] as const).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select></label>
        </div>
        <p>Drag it along the wall to place it.{opening.type === "gap" ? " It joins two rooms into one space, such as an L-shaped room." : ""}</p>
        <div className="row">
          <button onClick={() => { editRoom((r) => ({ ...r, openings: r.openings.filter((_, i) => i !== picked!.opening) })); setPicked({ room: room.id }); }}><Trash2 size={18} aria-hidden />Remove</button>
          <button onClick={() => setPicked({ room: room.id })}>Back to the room</button>
        </div>
      </>
    );
  else if (room)
    panel = (
      <>
        <div className="fields">
          <label>Kind of room<select value={room.type} onChange={(e) => pickType(e.target.value as RoomType)}>{roomTypes.map(([t, label]) => <option key={t} value={t}>{label}</option>)}</select></label>
          <label>Name<input key={room.id + room.name} defaultValue={room.name} maxLength={60} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== room.name) editRoom((r) => ({ ...r, name })); }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
          <Metres label="Width" value={round(room.bounds[2] - room.bounds[0])} onChange={(w) => editRoom((r) => ({ ...r, bounds: [r.bounds[0], r.bounds[1], round(r.bounds[0] + clamp(w, SMALLEST, 50)), r.bounds[3]] }))} />
          <Metres label="Length" value={round(room.bounds[3] - room.bounds[1])} onChange={(l) => editRoom((r) => ({ ...r, bounds: [r.bounds[0], r.bounds[1], r.bounds[2], round(r.bounds[1] + clamp(l, SMALLEST, 50))] }))} />
          <label>Floor<select value={room.floor ?? ""} onChange={(e) => editRoom((r) => ({ ...r, floor: e.target.value || null }))}><option value="">Usual for this room</option>{floorNames.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
        </div>
        <label className="tick"><input type="checkbox" checked={room.named ?? true} onChange={(e) => editRoom((r) => ({ ...r, named: e.target.checked }))} />Show name in the 3D view</label>
        {room.type === "balcony" && (
          <div className="row sides">
            <span>Wall instead of railing:</span>
            {([["n", "Top"], ["s", "Bottom"], ["w", "Left"], ["e", "Right"]] as [Side, string][]).map(([s, label]) => (
              <label key={s} className="tick"><input type="checkbox" checked={!!room.walled?.includes(s)} onChange={(e) => editRoom((r) => ({ ...r, walled: e.target.checked ? [...(r.walled ?? []), s] : r.walled!.filter((x) => x !== s) }))} />{label}</label>
            ))}
          </div>
        )}
        <div className="row">
          {openingTypes.map(([t, label, width]) => <button key={t} onClick={() => addOpening(t, width)}><DoorOpen size={18} aria-hidden />{label}</button>)}
        </div>
        <div className="row">
          <button className="main" onClick={() => furnish(room)}><Armchair size={18} aria-hidden />Furniture and lights</button>
          <button onClick={() => { change({ ...plan, rooms: plan.rooms.filter((r) => r !== room) }); setPicked(null); }}><Trash2 size={18} aria-hidden />Delete room</button>
        </div>
      </>
    );
  else
    panel = (
      <>
        <h2>{plan.rooms.length} {plan.rooms.length === 1 ? "room" : "rooms"}</h2>
        <p>Tap a room to change it. Drag it next to another and they join. Furniture is added for you, and you can change it in each room.</p>
        <div className="row">
          {plan.picture ? <button onClick={() => { setRuler([]); setTool("scale"); }}><Ruler size={18} aria-hidden />Picture size</button>
            : <button onClick={() => file.current!.click()}><ImagePlus size={18} aria-hidden />Trace a picture</button>}
          <button onClick={() => planFile.current!.click()}><FileUp size={18} aria-hidden />Open a plan file</button>
        </div>
      </>
    );

  return (
    <div className="editor" role="dialog" aria-label="House plan">
      <div className="bar">
        <button className="round" aria-label="Close without saving" title="Close" onClick={() => (dirty ? setLeaving(true) : onClose())}><Close size={20} aria-hidden /></button>
        <h1>House plan</h1>
        <button className="round" aria-label="Undo" title="Undo" disabled={!past.length} onClick={undo}><Undo2 size={20} aria-hidden /></button>
        <button className="save-plan" disabled={busy || !dirty || !plan?.rooms.length || clashing.size > 0} onClick={save}><Check size={18} aria-hidden />{busy ? "Saving" : "Save"}</button>
      </div>
      <div className="board">
        <svg ref={board} data-tool={tool} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <defs>
            <pattern id="grid" width={cam.zoom} height={cam.zoom} patternUnits="userSpaceOnUse" x={X(0)} y={Y(0)}>
              <path d={`M ${cam.zoom} 0 H 0 V ${cam.zoom}`} fill="none" stroke="rgb(255 255 255 / 0.09)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
          {plan?.picture && <image href={plan.picture.data} x={X(plan.picture.at[0])} y={Y(plan.picture.at[1])} width={plan.picture.size[0] * cam.zoom} height={plan.picture.size[1] * cam.zoom} preserveAspectRatio="none" opacity={tool === "scale" ? 1 : 0.7} />}
          {ordered.map((r) => {
            const [x0, y0, x1, y1] = r.bounds;
            const chosen = r.id === picked?.room;
            const w = (x1 - x0) * cam.zoom;
            const h = (y1 - y0) * cam.zoom;
            return (
              <g key={r.id} className="room" data-chosen={chosen} data-clash={clashing.has(r.id)} data-rail={r.type === "balcony"} data-dim={!!furnishing && furnishing !== r}>
                <rect data-hit="room" data-room={r.id} x={X(x0)} y={Y(y0)} width={w} height={h} fill={colours[r.type]} fillOpacity={plan!.picture ? 0.45 : 0.85} />
                <text x={X(x0) + w / 2} y={Y(y0) + h / 2} className="room-name" visibility={furnishing ? "hidden" : undefined}>
                  {w > 54 && h > 24 && <tspan>{w > r.name.length * 8.4 ? r.name : `${r.name.slice(0, Math.max(3, Math.floor(w / 9)))}…`}</tspan>}
                  {w > 84 && h > 48 && <tspan className="size" x={X(x0) + w / 2} dy={17}>{round(x1 - x0)} × {round(y1 - y0)} m</tspan>}
                </text>
                {r.furniture?.map((f, i) => {
                  const [fw, fd] = [f.size[0] * cam.zoom, f.size[1] * cam.zoom];
                  const label = pieces[f.type]?.[0] ?? f.type;
                  return (
                    <g key={i} className="item" data-thing="item" data-index={i} data-chosen={chosen && picked?.item === i} transform={`translate(${X(x0 + f.at[0])} ${Y(y0 + f.at[1])})`}>
                      <g transform={`rotate(${-f.turn})`}>
                        <rect x={-fw / 2} y={-fd / 2} width={fw} height={fd} rx={4} style={toned.includes(f.type) && f.tone ? { fill: toneColours[f.tone] } : undefined} />
                        <line x1={-fw / 2 + 2} x2={fw / 2 - 2} y1={-fd / 2 + 2} y2={-fd / 2 + 2} />
                        {furnishing && <rect x={-Math.max(fw, 34) / 2} y={-Math.max(fd, 34) / 2} width={Math.max(fw, 34)} height={Math.max(fd, 34)} className="reach" />}
                      </g>
                      {furnishing === r && covers(f)[0] * cam.zoom > label.length * 6.4 && covers(f)[1] * cam.zoom > 14 && <text>{label}</text>}
                    </g>
                  );
                })}
                {furnishing === r && devices.filter((d) => d.room === r.id).map((d) => {
                  const [dx, dy] = spotOf(d, plan!);
                  return (
                    <g key={d.id} className="spot" data-thing="device" data-id={d.id} data-chosen={picked?.device === d.id} transform={`translate(${X(x0 + dx)} ${Y(y0 + dy)})`}>
                      <title>{d.name}</title>
                      <circle r={22} fill="transparent" />
                      <circle r={14} className="face" />
                      <g transform="translate(-8 -8)"><DeviceIcon device={d as unknown as Device} size={16} /></g>
                    </g>
                  );
                })}
                {r.openings.map((o, i) => {
                  const [a, b, c, d] = endsOf(r, o);
                  const line = { x1: X(a), y1: Y(b), x2: X(c), y2: Y(d) };
                  return (
                    <g key={i} className="opening" data-kind={o.type} data-chosen={chosen && picked?.opening === i}>
                      <line {...line} className="gap" />
                      {o.type !== "gap" && <line {...line} className="mark" />}
                      <line {...line} className="grab" data-hit="opening" data-room={r.id} data-index={i} />
                    </g>
                  );
                })}
                {chosen && picked?.opening === undefined && tool === "move" && (
                  <>
                    {([["nw", x0, y0], ["ne", x1, y0], ["sw", x0, y1], ["se", x1, y1], ["n", (x0 + x1) / 2, y0], ["s", (x0 + x1) / 2, y1], ["w", x0, (y0 + y1) / 2], ["e", x1, (y0 + y1) / 2]] as const)
                      .filter(([edges]) => edges.length === 2 || (across(edges as Side) ? w : h) > 110)
                      .map(([edges, x, y]) => (
                        <g key={edges} data-hit="edge" data-edges={edges} data-room={r.id} className="grip">
                          <circle cx={X(x)} cy={Y(y)} r={20} fill="transparent" />
                          <circle cx={X(x)} cy={Y(y)} r={edges.length === 2 ? 7.5 : 5.5} className="dot" />
                        </g>
                      ))}
                  </>
                )}
              </g>
            );
          })}
          {drawing && (
            <g className="room" data-chosen="true">
              <rect x={X(drawing[0])} y={Y(drawing[1])} width={(drawing[2] - drawing[0]) * cam.zoom} height={(drawing[3] - drawing[1]) * cam.zoom} fill="#4ea4ff" fillOpacity={0.3} />
              <text className="room-name" x={X((drawing[0] + drawing[2]) / 2)} y={Y((drawing[1] + drawing[3]) / 2)}>{round(drawing[2] - drawing[0])} × {round(drawing[3] - drawing[1])} m</text>
            </g>
          )}
          {ruler.length === 2 && <line className="ruler" x1={X(ruler[0][0])} y1={Y(ruler[0][1])} x2={X(ruler[1][0])} y2={Y(ruler[1][1])} />}
          {ruler.map(([x, y], i) => <circle key={i} className="ruler" cx={X(x)} cy={Y(y)} r={6} />)}
        </svg>
        {plan && tool === "move" && <button className="draw" onClick={() => { setTool("draw"); setPicked(null); }}><PenLine size={18} aria-hidden />Add room</button>}
        {plan && <button className="round fit" aria-label="Show the whole plan" title="Show the whole plan" onClick={() => showAll(plan)}><Maximize size={19} aria-hidden /></button>}
      </div>
      <div className="side">
        {clashing.size > 0 && <p className="problem" role="alert">The red rooms overlap. Move or resize one of them.</p>}
        {problem && <p className="problem" role="alert">{problem}</p>}
        {leaving ? (
          <>
            <h2>Leave without saving?</h2>
            <p>Your changes to the plan will be lost.</p>
            <div className="row"><button onClick={onClose}>Leave</button><button onClick={() => setLeaving(false)}>Keep editing</button></div>
          </>
        ) : panel}
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { addPicture(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={planFile} type="file" accept=".json,application/json" hidden onChange={(e) => { openPlan(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
