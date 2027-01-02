"""The web app: a small API, a live update channel, and the dashboard files."""
import asyncio
import ipaddress
import json
import mimetypes
import socket
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Body, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from .drivers import DriverError, SimulatedDriver
from .homeassistant import HomeAssistant, HubError, available, domain, limits_of, state_of
from .models import ChosenDevice, HubSettings, read_command
from .placement import place, place_at
from .plan import Plan, build, furniture_of, plan_of_sample, walls_of
from .store import Store

ROOT = Path(__file__).resolve().parent.parent

# When this runs as a Home Assistant app: where it reaches Home Assistant, and the only
# address that may open it. Home Assistant has already checked who is logged in there.
APP_HUB = "ws://supervisor/core/websocket"
APP_GATE = "172.30.32.2"

# Some Windows PCs have .js registered as plain text, and browsers then refuse to run it.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("font/woff2", ".woff2")


def is_home_address(host: str | None) -> bool:
    """True for localhost, IP addresses and names that exist only on a home network.

    Stops a website from pointing its own domain at this computer and using the dashboard.
    """
    name = urlsplit(f"//{host or ''}").hostname or ""
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        return bool(name) and ("." not in name or name.endswith((".local", ".lan", ".home")))


def is_own_page(headers) -> bool:
    """False when another website, open in the same browser, is making the call."""
    origin = headers.get("origin")
    return is_home_address(headers.get("host")) and (origin is None or urlsplit(origin).netloc == headers.get("host"))


class Home:
    """Everything that is running: the stored house, the open screens and the Home Assistant connection."""

    def __init__(self, store: Store):
        self.store = store
        self.screens: set[WebSocket] = set()
        self.locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self.simulated = SimulatedDriver()
        self.hub: HomeAssistant | None = None
        self.slug: str | None = None
        self.builtin = False  # running inside Home Assistant, so there is nothing to connect

    async def broadcast(self, message: dict) -> None:
        for ws in list(self.screens):
            try:
                await ws.send_json(message)
            except (WebSocketDisconnect, RuntimeError):
                self.screens.discard(ws)

    def hub_info(self) -> dict:
        now = {"address": self.hub.address, "status": self.hub.status} if self.hub else {"address": None, "status": "none"}
        return {**now, "builtin": self.builtin}

    async def start_page(self) -> tuple[str, dict]:
        """This app's page in Home Assistant, and the settings that say which page opens first for everyone."""
        if not self.builtin:
            raise HTTPException(409, "This works only inside Home Assistant.")
        if self.hub is None or self.hub.status != "connected":
            raise HTTPException(409, "Home Assistant is not connected right now.")
        # Home Assistant names an app's container after the app, with dashes.
        slug = self.slug or socket.gethostname().replace("-", "_")
        try:
            panels = await self.hub.request("get_panels")
            if slug not in panels:
                raise HTTPException(409, "Home 3D is not in the Home Assistant menu. Turn on Show in sidebar on its app page first.")
            saved = await self.hub.request("frontend/get_system_data", key="core")
        except DriverError as e:
            raise HTTPException(502, str(e)) from e
        return slug, (saved or {}).get("value") or {}

    def house(self) -> dict:
        return {**self.store.house(), "hub": self.hub_info()}

    async def update(self, device_id: str, **changes) -> None:
        device = self.store.update_device(device_id, **changes)
        if device:
            await self.broadcast({"type": "device", "device": device})

    # Home Assistant

    def use_hub(self, address: str, token: str, url: str | None = None) -> None:
        self.hub = HomeAssistant(address, token, self.entity_changed, self.hub_changed, url)
        self.hub.start()

    async def drop_hub(self) -> None:
        if self.hub:
            await self.hub.stop()
            self.hub = None

    async def entity_changed(self, entity: str) -> None:
        raw = self.hub.states.get(entity) if self.hub else None
        for d in self.store.devices():
            if d["config"].get("entity") == entity:
                await self.update(d["id"], **self.live(raw, d))

    @staticmethod
    def live(raw: dict | None, before: dict) -> dict:
        if not available(raw):
            return {"available": False}
        limits = limits_of(raw)
        return {"available": True, "limits": limits, "state": state_of(raw, limits, before["state"])}

    async def hub_changed(self) -> None:
        await self.broadcast({"type": "hub", "hub": self.hub_info()})
        for d in self.store.devices():
            if entity := d["config"].get("entity"):
                await self.entity_changed(entity)

    def choose_devices(self, chosen: list[ChosenDevice]) -> None:
        chosen = list({c.entity: c for c in chosen}.values())
        rooms = {r["id"]: r["bounds"] for r in self.store.rooms()}
        walls = self.store.walls()
        old = {d["id"]: d for d in self.store.devices()}
        kinds = []
        for c in chosen:
            raw = self.hub.states.get(c.entity)
            if raw is None or c.room not in rooms:
                raise HTTPException(422, f"{c.entity} is no longer available. Reload the list.")
            kinds.append("light" if c.light and domain(c.entity) in ("switch", "input_boolean")
                         else {"climate": "ac", "input_boolean": "switch"}.get(domain(c.entity), domain(c.entity)))
        totals = Counter(zip((c.room for c in chosen), kinds))
        seen: Counter = Counter()
        places = json.loads(self.store.setting("plan") or "{}").get("places", {})
        devices = []
        for c, kind in zip(chosen, kinds):
            raw = self.hub.states[c.entity]
            spot = (c.room, kind)
            before = old.get(c.entity, {"state": {}})
            limits = limits_of(raw)
            devices.append({
                "id": c.entity, "room": c.room, "kind": kind, "driver": "homeassistant",
                "name": raw["attributes"].get("friendly_name") or c.entity,
                "place": place_at(kind, rooms[c.room], put["at"]) if (put := places.get(c.entity)) and put["room"] == c.room
                else place(kind, rooms[c.room], seen[spot], totals[spot], walls), "config": {"entity": c.entity},
                "limits": limits, "state": state_of(raw, limits, before["state"]), "available": available(raw),
            })
            seen[spot] += 1
        self.store.replace_devices(devices)

    def save_plan(self, plan: Plan) -> int:
        """Puts the new plan in place. Devices stay in their room; returns how many lost theirs."""
        rooms, walls, furniture = build(plan)
        ids = {r["id"]: r for r in rooms}
        names = {r["name"].casefold(): r for r in reversed(rooms)}
        old = {r["id"]: r["name"].casefold() for r in self.store.rooms()}
        before = self.store.devices()
        kept = []
        for d in before:
            if room := ids.get(d["room"]) or names.get(old[d["room"]]):
                kept.append({**d, "room": room["id"], "rev": d["rev"] + 1})
        totals = Counter((d["room"], d["kind"]) for d in kept)
        seen: Counter = Counter()
        for d in kept:
            spot = (d["room"], d["kind"])
            put = plan.places.get(d["id"])
            bounds = ids[d["room"]]["bounds"]
            d["place"] = (place_at(d["kind"], bounds, put.at) if put and put.room == d["room"]
                          else place(d["kind"], bounds, seen[spot], totals[spot], walls))
            seen[spot] += 1
        self.store.replace_house(plan.model_dump_json(), rooms, walls, furniture, kept)
        return len(before) - len(kept)

    # Commands

    async def command(self, device_id: str, body: dict) -> dict:
        async with self.locks[device_id]:  # one command at a time per device, in order
            device = self.store.device(device_id)
            if device is None:
                raise HTTPException(404, "No such device")
            try:
                changes = read_command(device, body)
            except ValidationError as e:
                raise HTTPException(422, "Not a valid command") from e
            except ValueError as e:
                raise HTTPException(422, str(e)) from e
            driver = self.hub if device["driver"] == "homeassistant" else self.simulated
            try:
                if driver is None:
                    raise DriverError("Home Assistant is not connected.")
                result = await driver.send(device, changes)
            except DriverError as e:
                raise HTTPException(502, str(e)) from e
            current = self.store.device(device_id)
            if current is None:
                raise HTTPException(404, "No such device")
            await self.update(device_id, state={**current["state"], **result})
            return self.store.device(device_id)


def create_app(
    db_path: Path = ROOT / "home.db",
    seed_path: Path = ROOT / "backend" / "sample_house.json",
    web_path: Path = ROOT / "web",
    app_token: str | None = None,
    app_hub: str = APP_HUB,
    app_slug: str | None = None,
) -> FastAPI:
    """`app_token` is set when this runs as a Home Assistant app."""
    def allowed(connection) -> bool:
        if app_token:
            return connection.client is not None and connection.client.host == APP_GATE
        return is_own_page(connection.headers)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        home = app.state.home = Home(Store(db_path, seed_path))
        if app_token:
            home.builtin, home.slug = True, app_slug
            home.use_hub("Home Assistant", app_token, app_hub)
        elif saved := home.store.setting("homeassistant"):
            home.use_hub(**json.loads(saved))
        yield
        await home.drop_hub()
        home.store.close()

    app = FastAPI(title="Home dashboard", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def only_own_page(request, call_next):
        if not allowed(request):
            return JSONResponse({"detail": "Not allowed from this address"}, status_code=403)
        response = await call_next(request)
        # Ask every time whether the page changed, so an update shows at once. The files
        # under /assets get a new name with every change, so those can be kept.
        kept = request.url.path.startswith("/assets/") and response.status_code == 200
        response.headers["Cache-Control"] = "max-age=31536000, immutable" if kept else "no-cache"
        return response

    @app.get("/api/house")
    async def get_house():
        return app.state.home.house()

    @app.post("/api/devices/{device_id}")
    async def command(device_id: str, body: dict = Body()):
        return await app.state.home.command(device_id, body)

    @app.post("/api/hub")
    async def connect_hub(settings: HubSettings):
        """Tries the address and token, and keeps them only if they work. The token is never sent back."""
        home: Home = app.state.home
        if home.builtin:
            raise HTTPException(409, "The dashboard is already connected to this Home Assistant.")
        address, token = settings.address.strip(), settings.token.strip()
        try:
            await HomeAssistant(address, token, home.entity_changed, home.hub_changed).check()
        except HubError as e:
            raise HTTPException(400, str(e)) from e
        await home.drop_hub()
        home.store.set_setting("homeassistant", json.dumps({"address": address, "token": token}))
        home.use_hub(address, token)
        await home.hub_changed()
        return home.hub_info()

    @app.delete("/api/hub")
    async def forget_hub():
        home: Home = app.state.home
        if home.builtin:
            raise HTTPException(409, "The dashboard is part of this Home Assistant.")
        await home.drop_hub()
        home.store.set_setting("homeassistant", None)
        home.store.use_sample_devices()
        await home.broadcast({"type": "house", "house": home.house()})
        return home.hub_info()

    @app.get("/api/start")
    async def get_start():
        slug, settings = await app.state.home.start_page()
        return {"first": settings.get("default_panel") == slug, "path": f"/{slug}"}

    @app.put("/api/start")
    async def set_start(first: Annotated[bool, Body(embed=True)]):
        """Opens this dashboard first for everyone, or goes back to the page that was first before."""
        home: Home = app.state.home
        slug, settings = await home.start_page()
        now = settings.get("default_panel")
        if first != (now == slug):
            if first:
                home.store.set_setting("first_before", now)
                settings["default_panel"] = slug
            elif before := home.store.setting("first_before"):
                settings["default_panel"] = before
            else:
                settings.pop("default_panel")
            try:
                await home.hub.request("frontend/set_system_data", key="core", value=settings)
            except DriverError as e:
                raise HTTPException(502, str(e)) from e
        return {"first": first, "path": f"/{slug}"}

    @app.get("/api/hub/entities")
    async def entities():
        home: Home = app.state.home
        if home.hub is None or home.hub.status != "connected":
            raise HTTPException(409, "Home Assistant is not connected right now.")
        rooms = {r["name"].casefold(): r["id"] for r in home.store.rooms()}
        shown = {d["id"]: d for d in home.store.devices() if d["driver"] == "homeassistant"}
        found = await home.hub.entities()
        for e in found:
            now = shown.get(e["entity"])
            # Before the first choice, suggest the room whose name matches the Home Assistant area.
            e["room"] = now["room"] if now else (None if shown else rooms.get((e["area"] or "").casefold()))
            e["light"] = bool(now and now["kind"] == "light" and e["kind"] == "switch")
        return found

    @app.put("/api/hub/devices")
    async def choose_devices(chosen: list[ChosenDevice]):
        home: Home = app.state.home
        if home.hub is None or home.hub.status != "connected":
            raise HTTPException(409, "Home Assistant is not connected right now.")
        home.choose_devices(chosen)
        await home.broadcast({"type": "house", "house": home.house()})
        return {"devices": len(chosen)}

    @app.get("/api/plan")
    async def get_plan():
        """The plan as the person drew it, or null while the sample house shows."""
        store = app.state.home.store
        saved = store.setting("plan")
        corner = {r["id"]: r["bounds"] for r in store.rooms()}
        devices = [{"id": d["id"], "name": d["name"], "kind": d["kind"], "look": d["look"], "room": d["room"],
                    "at": [round(d["place"][0] - corner[d["room"]][0], 2), round(d["place"][2] - corner[d["room"]][1], 2)]}
                   for d in store.devices()]
        return {"plan": json.loads(saved) if saved else None, "sample": plan_of_sample(store.sample()), "devices": devices}

    def read_plan(body: dict) -> Plan:
        try:
            return Plan.model_validate(body)
        except ValidationError as e:
            first = e.errors()[0]
            raise HTTPException(422, str(first["ctx"]["error"]) if first["type"] == "value_error" else "That plan can't be used.") from e

    @app.post("/api/plan/try")
    async def try_plan(body: dict = Body()):
        """Checks a plan and furnishes its rooms, without saving anything."""
        plan = read_plan(body)
        walls = walls_of(plan.rooms)
        return {"plan": plan.model_dump(), "furniture": {r.id: furniture_of(r, walls) for r in plan.rooms}}

    @app.put("/api/plan")
    async def save_plan(body: dict = Body()):
        home: Home = app.state.home
        lost = home.save_plan(read_plan(body))
        await home.broadcast({"type": "house", "house": home.house()})
        return {"lost": lost}

    @app.websocket("/ws")
    async def live(ws: WebSocket):
        home: Home = app.state.home
        if not allowed(ws):
            await ws.close(1008)
            return
        await ws.accept()
        home.screens.add(ws)
        try:
            await ws.send_json({"type": "house", "house": home.house()})
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            home.screens.discard(ws)

    if web_path.is_dir():
        app.mount("/", StaticFiles(directory=web_path, html=True), name="web")
    return app
