"""SQLite storage: the house plan, the devices, their last known state, and the connection."""
import json
import sqlite3
from pathlib import Path

from .plan import Plan, build

VERSION = 4
SCHEMA = """
CREATE TABLE house (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, plan TEXT NOT NULL);
CREATE TABLE rooms (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL,
    bounds TEXT NOT NULL, floor TEXT NOT NULL);
CREATE TABLE devices (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, room TEXT NOT NULL REFERENCES rooms(id),
    name TEXT NOT NULL, kind TEXT NOT NULL, look TEXT, place TEXT NOT NULL,
    driver TEXT NOT NULL, config TEXT NOT NULL, limits TEXT NOT NULL,
    state TEXT NOT NULL, available INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 0);
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class Store:
    def __init__(self, db_path: Path, seed_path: Path):
        self.seed_path = seed_path
        self.db = sqlite3.connect(db_path)
        self.db.row_factory = sqlite3.Row
        version = self.db.execute("PRAGMA user_version").fetchone()[0]
        if version in (2, 3):
            self._refresh_house()
        elif version != VERSION:
            # Only the first release is older than 2, and it held nothing but the sample house.
            self.db.executescript(
                "BEGIN; DROP TABLE IF EXISTS devices; DROP TABLE IF EXISTS rooms; DROP TABLE IF EXISTS house;"
                f"{SCHEMA} PRAGMA user_version = {VERSION}; COMMIT;"
            )
        self.db.execute("PRAGMA foreign_keys = ON")
        if self.db.execute("SELECT 1 FROM house").fetchone() is None:
            self._seed_house()

    def _seed(self) -> dict:
        return json.loads(self.seed_path.read_text(encoding="utf-8"))

    def _refresh_house(self) -> None:
        """Versions 3 and 4 draw houses differently. The connection, the plan and the devices stay."""
        if plan := self.setting("plan"):
            rooms, walls, furniture = build(Plan.model_validate_json(plan))
            with self.db:
                self.db.execute("UPDATE house SET plan = ?", (json.dumps({"walls": walls, "furniture": furniture}),))
                for r in rooms:
                    self.db.execute("UPDATE rooms SET floor = ? WHERE id = ?", (r["floor"], r["id"]))
            self.db.execute(f"PRAGMA user_version = {VERSION}")
            return
        seed = self._seed()
        with self.db:
            self.db.execute("UPDATE house SET plan = ?", (self._plan(seed),))
            for r in seed["rooms"]:
                self.db.execute("UPDATE rooms SET floor = ? WHERE id = ?", (r["floor"], r["id"]))
        if any(d["driver"] == "simulated" for d in self.devices()):
            self.use_sample_devices()
        self.db.execute(f"PRAGMA user_version = {VERSION}")

    @staticmethod
    def _plan(seed: dict) -> str:
        return json.dumps({"walls": seed["walls"], "furniture": seed["furniture"]})

    def _seed_house(self) -> None:
        seed = self._seed()
        with self.db:
            self.db.execute(
                "INSERT INTO house VALUES (1, ?, ?)",
                (seed["name"], self._plan(seed)),
            )
            self._add_rooms(seed["rooms"])
        self.use_sample_devices()

    def _add_rooms(self, rooms: list[dict]) -> None:
        self.db.executemany("INSERT INTO rooms VALUES (?, ?, ?, ?, ?)",
                            [(r["id"], i, r["name"], json.dumps(r["bounds"]), r["floor"]) for i, r in enumerate(rooms)])

    def use_sample_devices(self) -> None:
        """The sample devices belong in the sample house, so a plan of one's own starts without any."""
        self.replace_devices([] if self.setting("plan") else self._seed()["devices"])

    def sample(self) -> dict:
        return self._seed()

    def replace_house(self, plan: str, rooms: list[dict], walls: list[dict], furniture: list[dict], devices: list[dict]) -> None:
        """Saves a plan of one's own: as drawn, and as the 3D house needs it. All of it or nothing."""
        with self.db:
            self.db.execute("DELETE FROM devices")
            self.db.execute("DELETE FROM rooms")
            self._add_rooms(rooms)
            self.db.execute("UPDATE house SET name = 'Home', plan = ?", (json.dumps({"walls": walls, "furniture": furniture}),))
            self.db.execute("INSERT OR REPLACE INTO settings VALUES ('plan', ?)", (plan,))
            self._add_devices(devices)

    def walls(self) -> list[dict]:
        return json.loads(self.db.execute("SELECT plan FROM house").fetchone()["plan"])["walls"]

    def replace_devices(self, devices: list[dict]) -> None:
        with self.db:
            self.db.execute("DELETE FROM devices")
            self._add_devices(devices)

    def _add_devices(self, devices: list[dict]) -> None:
        self.db.executemany(
            "INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(d["id"], i, d["room"], d["name"], d["kind"], d.get("look"), json.dumps(d["place"]), d["driver"],
              json.dumps(d.get("config", {})), json.dumps(d.get("limits", {})), json.dumps(d["state"]),
              d.get("available", True), d.get("rev", 0)) for i, d in enumerate(devices)],
        )

    def house(self) -> dict:
        row = self.db.execute("SELECT name, plan FROM house").fetchone()
        plan = json.loads(self.setting("plan") or '{"rooms": []}')
        unnamed = {r["id"] for r in plan["rooms"] if not r.get("named", True)}
        rooms = [{**r, "named": r["id"] not in unnamed} for r in self.rooms()]
        return {"name": row["name"], "rooms": rooms, **json.loads(row["plan"]), "devices": self.devices()}

    def rooms(self) -> list[dict]:
        return [
            {"id": r["id"], "name": r["name"], "bounds": json.loads(r["bounds"]), "floor": r["floor"]}
            for r in self.db.execute("SELECT * FROM rooms ORDER BY position")
        ]

    def devices(self) -> list[dict]:
        return [self._device(r) for r in self.db.execute("SELECT * FROM devices ORDER BY position")]

    def device(self, device_id: str) -> dict | None:
        row = self.db.execute("SELECT * FROM devices WHERE id = ?", (device_id,)).fetchone()
        return self._device(row) if row else None

    def update_device(self, device_id: str, **changes) -> dict | None:
        """Save new state, limits or availability. Returns the device, or None if nothing is different."""
        device = self.device(device_id)
        if device is None or all(device[k] == v for k, v in changes.items()):
            return None
        new = {**device, **changes}
        with self.db:
            self.db.execute(
                "UPDATE devices SET state = ?, limits = ?, available = ?, rev = rev + 1 WHERE id = ?",
                (json.dumps(new["state"]), json.dumps(new["limits"]), new["available"], device_id),
            )
        return self.device(device_id)

    @staticmethod
    def _device(r: sqlite3.Row) -> dict:
        return {
            "id": r["id"], "room": r["room"], "name": r["name"], "kind": r["kind"], "look": r["look"],
            "place": json.loads(r["place"]), "driver": r["driver"], "config": json.loads(r["config"]),
            "limits": json.loads(r["limits"]), "state": json.loads(r["state"]),
            "available": bool(r["available"]), "rev": r["rev"],
        }

    def setting(self, name: str) -> str | None:
        row = self.db.execute("SELECT value FROM settings WHERE name = ?", (name,)).fetchone()
        return row["value"] if row else None

    def set_setting(self, name: str, value: str | None) -> None:
        with self.db:
            if value is None:
                self.db.execute("DELETE FROM settings WHERE name = ?", (name,))
            else:
                self.db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", (name, value))

    def close(self) -> None:
        self.db.close()
