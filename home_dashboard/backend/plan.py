"""Turns the rooms a person draws into walls, doors and furniture for the 3D house."""
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .models import Strict, Text

Metres = Annotated[float, Field(ge=-100, le=100, allow_inf_nan=False)]
Side = Literal["n", "s", "w", "e"]
RoomType = Literal["living", "bedroom", "kitchen", "bathroom", "dining", "office", "store", "lift", "balcony", "other"]
FLOORS = {"living": "wood", "bedroom": "walnut", "kitchen": "tile", "bathroom": "wet", "dining": "greystone", "office": "wood",
          "store": "tile", "lift": "greystone", "balcony": "terracotta", "other": "wood"}
Floor = Literal["wood", "lightwood", "walnut", "marble", "tile", "greystone", "wet", "stone", "terracotta"]
ItemType = Literal["sofa", "cornersofa", "armchair", "table", "tvunit", "rug", "dining", "chair", "desk", "officechair", "bed",
                   "sidetable", "wardrobe", "display", "cabinet", "shoes", "counter", "island", "fridge", "washer", "toilet", "basin",
                   "shower", "swing", "plant", "lift"]
HEIGHTS = {"table": 0.38, "cabinet": 0.45, "shoes": 1.0}
ALIGN = 0.12  # walls closer together than this are one wall
SMALLEST, LARGEST = 0.5, 60


class PlanOpening(Strict):
    type: Literal["door", "window", "glass", "gap"]
    side: Side
    at: Metres  # from the left or top end of that side to the middle
    width: Annotated[float, Field(ge=0.3, le=30)]


class PlanItem(Strict):
    """A piece of furniture. `at` is its middle, from the top left corner of the room."""
    type: ItemType
    at: Annotated[list[Metres], Field(min_length=2, max_length=2)]
    size: Annotated[list[Annotated[float, Field(ge=0.1, le=10)]], Field(min_length=2, max_length=2)]
    turn: Literal[0, 90, 180, 270] = 0
    tone: Literal["blue", "maroon", "brown", "grey", "cream"] | None = None


class PlanRoom(Strict):
    id: Annotated[str, Field(min_length=1, max_length=60)]
    name: Annotated[str, Field(min_length=1, max_length=60)]
    type: RoomType
    bounds: Annotated[list[Metres], Field(min_length=4, max_length=4)]  # left, top, right, bottom
    furnished: bool = True
    openings: Annotated[list[PlanOpening], Field(max_length=30)] = []
    floor: Floor | None = None  # None: what suits the type
    furniture: Annotated[list[PlanItem], Field(max_length=60)] | None = None  # None: placed automatically
    named: bool = True  # shows its name over the house
    walled: list[Side] = []  # sides of a balcony with a wall where a railing would be


class Spot(Strict):
    """Where the person put a lamp or another device, from the top left corner of its room."""
    room: Annotated[str, Field(max_length=60)]
    at: Annotated[list[Metres], Field(min_length=2, max_length=2)]


class Picture(Strict):
    """A photo or drawing to trace over. Kept with the plan, and shown only in the editor."""
    data: Annotated[str, Field(max_length=3_000_000, pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")]
    at: Annotated[list[Metres], Field(min_length=2, max_length=2)]
    size: Annotated[list[Annotated[float, Field(gt=0, le=500)]], Field(min_length=2, max_length=2)]


class Plan(Strict):
    rooms: Annotated[list[PlanRoom], Field(min_length=1, max_length=40)]
    picture: Picture | None = None
    places: Annotated[dict[str, Spot], Field(max_length=300)] = {}  # by device

    @model_validator(mode="after")
    def tidy(self):
        """Lines up walls that nearly meet, and moves the house to the corner of the plan."""
        if len({r.id for r in self.rooms}) != len(self.rooms):
            raise ValueError("Two rooms have the same id")
        for axis in (0, 1):
            line: dict[float, float] = {}
            start = None
            for v in sorted({r.bounds[i] for r in self.rooms for i in (axis, axis + 2)}):
                if start is None or v - start > ALIGN:
                    start = v
                line[v] = start
            first = min(line.values())
            for r in self.rooms:
                for i in (axis, axis + 2):
                    r.bounds[i] = round(line[r.bounds[i]] - first, 2)
            if self.picture:
                self.picture.at[axis] = round(self.picture.at[axis] - first, 3)
        for r in self.rooms:
            x0, z0, x1, z1 = r.bounds
            if x1 - x0 < SMALLEST or z1 - z0 < SMALLEST:
                raise ValueError(f"{r.name} is too small.")
            if x1 > LARGEST or z1 > LARGEST:
                raise ValueError("The house is too big for the plan.")
        for i, a in enumerate(self.rooms):
            for b in self.rooms[i + 1:]:
                if overlap(a.bounds, b.bounds):
                    raise ValueError(f"{a.name} and {b.name} overlap.")
        return self


def overlap(a, b) -> bool:
    return a[0] < b[2] - 0.001 and b[0] < a[2] - 0.001 and a[1] < b[3] - 0.001 and b[1] < a[3] - 0.001


def walls_of(rooms: list[PlanRoom]) -> list[dict]:
    """One wall for each straight stretch: outer, inner, or a rail around a balcony."""
    walls = []
    for axis in (0, 1):  # 0: walls that run along x, 1: along z
        across = 1 - axis
        for line in sorted({r.bounds[i] for r in rooms for i in (across, across + 2)}):
            before = [r for r in rooms if r.bounds[across + 2] == line]
            after = [r for r in rooms if r.bounds[across] == line]
            cuts = sorted({r.bounds[i] for r in before + after for i in (axis, axis + 2)})
            runs: list[tuple] = []
            for a, b in zip(cuts, cuts[1:]):
                def beside(group, side):
                    room = next((r for r in group if r.bounds[axis] <= a and r.bounds[axis + 2] >= b), None)
                    return None if room is None else "out" if room.type == "balcony" and side not in room.walled else "in"
                sides = (beside(before, "se"[axis]), beside(after, "nw"[axis]))
                if "in" in sides:
                    kind = "inner" if sides == ("in", "in") else 1 if sides[0] == "in" else -1
                elif "out" in sides and None in sides:
                    kind = "rail"
                else:
                    continue
                if runs and runs[-1][2] == kind and runs[-1][1] == a:
                    runs[-1] = (runs[-1][0], b, kind)
                else:
                    runs.append((a, b, kind))
            for a, b, kind in runs:
                wall = {"from": [a, line] if axis == 0 else [line, a], "to": [b, line] if axis == 0 else [line, b], "openings": []}
                if kind == "rail":
                    wall["rail"] = True
                elif kind != "inner":
                    wall["outward"] = [0, kind] if axis == 0 else [kind, 0]
                wall["openings"] = openings_on(rooms, axis, line, a, b)
                walls.append(wall)
    return walls


def openings_on(rooms: list[PlanRoom], axis: int, line: float, a: float, b: float) -> list[dict]:
    found = []
    for r in rooms:
        for o in r.openings:
            if (o.side in "ns") != (axis == 0) or r.bounds[(1 if axis == 0 else 0) + (2 if o.side in "se" else 0)] != line:
                continue
            middle = r.bounds[axis] + o.at
            start, end = max(a, middle - o.width / 2), min(b, middle + o.width / 2)
            if a <= middle <= b and end - start > 0.2:
                found.append((round(start - a, 2), round(end - a, 2), o.type))
    openings, free = [], 0.0
    for start, end, type_ in sorted(found):  # both rooms may have drawn the same door
        if start >= free:
            openings.append({"type": type_, "at": round((start + end) / 2, 3), "width": round(end - start, 2)})
            free = end
    return openings


class Furnisher:
    """Puts furniture along the walls where it fits and blocks no door."""

    def __init__(self, room: PlanRoom, walls: list[dict]):
        self.room, self.items, self.taken = room, [], []
        for w in walls:
            for o in w["openings"]:
                if o["type"] == "window":
                    continue
                flat = w["from"][1] == w["to"][1]
                x, z = (w["from"][0] + o["at"], w["from"][1]) if flat else (w["from"][0], w["from"][1] + o["at"])
                half = [o["width"] / 2, 0.8] if flat else [0.8, o["width"] / 2]
                self.taken.append([x - half[0], z - half[1], x + half[0], z + half[1]])

    def length(self, side: str) -> float:
        x0, z0, x1, z1 = self.room.bounds
        return x1 - x0 if side in "ns" else z1 - z0

    def put(self, type_: str, side: str, along: float, size: tuple, out: float = 0.0, **more) -> bool:
        x0, z0, x1, z1 = self.room.bounds
        w, d = size
        away = 0.12 + out + d / 2
        x, z, turn = {"n": (x0 + along, z0 + away, 0), "s": (x0 + along, z1 - away, 180),
                      "w": (x0 + away, z0 + along, 90), "e": (x1 - away, z0 + along, -90)}[side]
        half = (w / 2, d / 2) if side in "ns" else (d / 2, w / 2)
        box = [x - half[0], z - half[1], x + half[0], z + half[1]]
        if box[0] < x0 + 0.05 or box[1] < z0 + 0.05 or box[2] > x1 - 0.05 or box[3] > z1 - 0.05:
            return False
        if type_ != "rug":
            if any(overlap(box, t) for t in self.taken):
                return False
            self.taken.append(box)
        self.items.append({"type": type_, "at": [round(x - x0, 2), round(z - z0, 2)], "size": [w, d], "turn": turn % 360, **more})
        return True

    def along_wall(self, type_: str, *sizes: tuple, sides: str = "nwes", spots=(0.5, 0.0, 1.0, 0.25, 0.75), **more):
        """The first size, wall and spot that works: (side, distance along it, size)."""
        for size in sizes:
            for spot in spots:
                for side in sides:
                    edge = size[0] / 2 + 0.12
                    along = edge + (self.length(side) - 2 * edge) * spot
                    if self.put(type_, side, along, size, **more):
                        return side, along, size
        return None

    def furnish(self) -> list[dict]:
        x0, z0, x1, z1 = self.room.bounds
        area = (x1 - x0) * (z1 - z0)
        corner = (0.0, 1.0)
        kind = self.room.type
        if kind == "bedroom":
            if bed := self.along_wall("bed", (1.6, 2.05), (1.0, 1.95)):
                side, along, (w, _) = bed
                for s in (-1, 1):
                    self.put("sidetable", side, along + s * (w / 2 + 0.28), (0.42, 0.42))
            self.along_wall("wardrobe", (2.0, 0.58), (1.2, 0.58), sides="senw")
        elif kind == "living":
            if sofa := self.along_wall("sofa", (2.1, 0.85), (1.6, 0.8), sides="swen"):
                side, along, (w, d) = sofa
                self.put("rug", side, along, (w + 0.4, 1.7), out=0.5)
                self.put("table", side, along, (1.0, 0.55), out=d + 0.4)
                across = {"n": "s", "s": "n", "w": "e", "e": "w"}[side]
                self.along_wall("tvunit", (2.2, 0.45), (1.5, 0.45), sides=across)
            self.along_wall("armchair", (0.85, 0.85), spots=corner)
        elif kind == "kitchen":
            side = None
            for length in (3.0, 2.4, 1.8, 1.2):
                if run := self.along_wall("counter", (length, 0.6), spots=corner):
                    side = run[0]
                    break
            self.along_wall("fridge", (0.6, 0.65), sides=(side or "") + "nwes", spots=(1.0, 0.0))
            if area > 12:
                self.along_wall("counter", (1.6, 0.6), spots=corner)
        elif kind == "bathroom":
            self.along_wall("shower", (0.9, 0.9), spots=corner)
            self.along_wall("toilet", (0.4, 0.65), spots=(0.0, 1.0, 0.5))
            self.along_wall("basin", (0.5, 0.42), spots=(0.5, 0.0, 1.0))
        elif kind == "dining":
            for size in ((1.8, 1.0), (1.2, 1.0)):
                if self.put("dining", "n", (x1 - x0) / 2, size, out=(z1 - z0 - size[1]) / 2 - 0.12):
                    break
            self.along_wall("display", (2.0, 0.45), (1.2, 0.45))
        elif kind == "office":
            if desk := self.along_wall("desk", (1.8, 0.7), (1.2, 0.6)):
                if self.put("officechair", desk[0], desk[1], (0.6, 0.6), out=desk[2][1] - 0.02):
                    self.items[-1]["turn"] = (self.items[-1]["turn"] + 180) % 360  # it faces the desk
        elif kind == "store":
            self.along_wall("cabinet", (1.2, 0.45), (0.8, 0.45))
        elif kind == "lift":
            self.along_wall("lift", (1.1, 0.14), out=-0.06)
        elif kind == "balcony":
            if min(x1 - x0, z1 - z0) > 2:
                self.along_wall("swing", (1.1, 1.0), spots=corner)
            self.along_wall("chair", (0.6, 0.6), spots=corner)
        if kind in ("living", "balcony", "other") and area > 4 or area > 14:
            self.along_wall("plant", (0.45, 0.45), spots=corner)
        return self.items


def build(plan: Plan) -> tuple[list[dict], list[dict], list[dict]]:
    """Rooms, walls and furniture as the 3D house wants them."""
    walls = walls_of(plan.rooms)
    rooms = [{"id": r.id, "name": r.name.strip() or "Room", "bounds": r.bounds, "floor": r.floor or FLOORS[r.type]} for r in plan.rooms]
    furniture = []
    for r in plan.rooms:
        x0, z0, x1, z1 = r.bounds
        for item in furniture_of(r, walls):
            x, z = (min(max(v, 0), size) for v, size in zip(item["at"], (x1 - x0, z1 - z0)))
            height = {"height": HEIGHTS[item["type"]]} if item["type"] in HEIGHTS else {}
            furniture.append({**item, "at": [round(x0 + x, 2), round(z0 + z, 2)], **height})
    return rooms, walls, furniture


def furniture_of(room: PlanRoom, walls: list[dict]) -> list[dict]:
    """What stands in a room, measured from its own corner: as the person placed it, or else a first idea."""
    if room.furniture is not None:
        return [i.model_dump(exclude_none=True) for i in room.furniture]
    return Furnisher(room, walls).furnish() if room.furnished else []


def plan_of_sample(seed: dict) -> dict:
    """The sample house in the editor's own form, as a start to change."""
    types = {"wood": "living", "walnut": "bedroom", "tile": "kitchen", "wet": "bathroom", "terracotta": "balcony"}
    rooms = []
    for r in seed["rooms"]:
        x0, z0, x1, z1 = r["bounds"]
        openings = []
        for w in seed["walls"]:
            flat = w["from"][1] == w["to"][1]
            for side, line in (("n", z0), ("s", z1)) if flat else (("w", x0), ("e", x1)):
                # A door between two rooms belongs to the one below or to the right of it.
                if w["from"][1 if flat else 0] != line or (not w.get("outward") and side in "se"):
                    continue
                low, high = (x0, x1) if flat else (z0, z1)
                for o in w["openings"]:
                    middle = w["from"][0 if flat else 1] + o["at"]
                    if low < middle < high and r["floor"] != "terracotta":
                        openings.append({"type": o["type"], "side": side, "at": round(middle - low, 2), "width": o["width"]})
        rooms.append({"id": r["id"], "name": r["name"], "type": "bedroom" if r["name"].startswith("Bed") else types[r["floor"]],
                      "bounds": r["bounds"], "furnished": True, "openings": openings})
    return {"rooms": rooms, "picture": None}
