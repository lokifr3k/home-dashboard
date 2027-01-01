"""Talks to Home Assistant over its WebSocket API.

Home Assistant stays in charge of the devices. This keeps one connection open,
hears about every change as it happens, and asks for actions.
"""
import asyncio
import json
import logging
import math
from collections.abc import Awaitable, Callable
from urllib.parse import urlsplit

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import WebSocketException

from .drivers import DriverError

log = logging.getLogger("uvicorn.error")

# Which kind of device each Home Assistant type becomes in the dashboard.
KINDS = {"light": "light", "switch": "switch", "input_boolean": "switch", "fan": "fan", "climate": "ac"}
SET_SPEED = 1  # Home Assistant's feature flag for fans with speeds


class HubError(Exception):
    """Something the person can act on, in plain words."""


def websocket_url(address: str) -> str:
    """'homeassistant.local', '192.168.1.5:8123' or a full link, as typed."""
    address = address.strip()
    if "://" not in address:
        address = f"http://{address}"
    parts = urlsplit(address)
    try:
        port = parts.port
    except ValueError:
        raise HubError("That address is not valid.") from None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise HubError("That address is not valid.")
    host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    if parts.scheme == "http":
        return f"ws://{host}:{port or 8123}/api/websocket"
    return f"wss://{host}{f':{port}' if port else ''}/api/websocket"


def domain(entity: str) -> str:
    return entity.split(".")[0]


def limits_of(raw: dict) -> dict:
    """What this device can do: fan speeds, AC modes and temperatures."""
    attrs = raw["attributes"]
    kind = KINDS[domain(raw["entity_id"])]
    if kind == "fan":
        step = attrs.get("percentage_step") or 0
        speeds = round(100 / step) if step and attrs.get("supported_features", 0) & SET_SPEED else 0
        return {"speeds": speeds if speeds <= 8 else 5}
    if kind == "ac":
        return {
            "min": attrs.get("min_temp", 16),
            "max": attrs.get("max_temp", 30),
            "step": attrs.get("target_temp_step") or 1,
            "modes": [m for m in attrs.get("hvac_modes", []) if m != "off"],
            "fans": attrs.get("fan_modes") or [],
        }
    if domain(raw["entity_id"]) == "light":
        modes = attrs.get("supported_color_modes") or []
        return {"dim": any(m not in ("onoff", "unknown") for m in modes)}
    return {}


def state_of(raw: dict, limits: dict, before: dict) -> dict:
    """Home Assistant's state in the dashboard's words. `before` fills in what it leaves out when off."""
    attrs = raw["attributes"]
    kind = KINDS[domain(raw["entity_id"])]
    if kind == "fan":
        percent = attrs.get("percentage")
        speed = math.ceil(percent * limits["speeds"] / 100) if percent and limits["speeds"] else before.get("speed")
        return {"on": raw["state"] == "on", "speed": speed}
    if kind == "ac":
        on = available(raw) and raw["state"] != "off"
        mode = raw["state"] if on else before.get("mode")
        if mode not in limits["modes"]:
            mode = "cool" if "cool" in limits["modes"] else next(iter(limits["modes"]), None)
        return {"on": on, "mode": mode, "temperature": attrs.get("temperature"), "fan": attrs.get("fan_mode"),
                "room": attrs.get("current_temperature")}
    state = {"on": raw["state"] == "on"}
    if limits.get("dim"):
        level = attrs.get("brightness")
        state["brightness"] = max(1, round(level * 100 / 255)) if level else before.get("brightness", 100)
    return state


def available(raw: dict | None) -> bool:
    return raw is not None and raw["state"] not in ("unavailable", "unknown")


def actions_for(entity: str, state: dict, limits: dict, changes: dict) -> list[tuple[str, str, dict]]:
    """The Home Assistant actions that carry out `changes`, in order."""
    where = domain(entity)
    if changes.get("on") is False:
        if where == "climate":
            return [(where, "set_hvac_mode", {"hvac_mode": "off"})]
        return [(where, "turn_off", {})]
    if where == "fan":
        actions = []
        if changes.get("on") and not state["on"]:
            actions.append((where, "turn_on", {}))
        if "speed" in changes:
            # Always sent by itself: the Atomberg integration ignores a speed given with turn_on.
            actions.append((where, "set_percentage", {"percentage": changes["speed"] * 100 // limits["speeds"]}))
        return actions
    if where == "climate":
        actions = []
        if "mode" in changes or changes.get("on"):
            actions.append((where, "set_hvac_mode", {"hvac_mode": changes.get("mode") or state["mode"]}))
        if "temperature" in changes:
            actions.append((where, "set_temperature", {"temperature": changes["temperature"]}))
        if "fan" in changes:
            actions.append((where, "set_fan_mode", {"fan_mode": changes["fan"]}))
        return actions
    if "brightness" in changes:
        return [(where, "turn_on", {"brightness_pct": changes["brightness"]})]
    return [(where, "turn_on", {})]


def matches(state: dict, changes: dict) -> bool:
    """Lamps round their brightness to the steps they have, so close is good enough."""
    return all(abs(state.get(k, 0) - v) <= 4 if k == "brightness" else state.get(k) == v for k, v in changes.items())


class HomeAssistant:
    """One connection. `status` is connecting, connected, unreachable or refused."""

    CALL_TIMEOUT = 10  # seconds for Home Assistant to carry out an action
    CONFIRM_TIMEOUT = 4  # seconds after that for the device to show the change

    def __init__(
        self,
        address: str,
        token: str,
        on_entity: Callable[[str], Awaitable[None]],
        on_status: Callable[[], Awaitable[None]],
        url: str | None = None,
    ):
        self.address = address
        self.url = url or websocket_url(address)
        self.keep_trying = url is not None  # as an app, the token is given by Home Assistant itself
        self.token = token
        self.status = "connecting"
        self.states: dict[str, dict] = {}
        self._on_entity = on_entity
        self._on_status = on_status
        self._ws: ClientConnection | None = None
        self._next_id = 0
        self._waiting: dict[int, asyncio.Future] = {}
        self._changed = asyncio.Condition()
        self._task: asyncio.Task | None = None

    async def check(self) -> None:
        """Try the address and token once. Raises HubError with the reason if they don't work."""
        try:
            async with asyncio.timeout(10):
                ws = await self._open()
                await ws.close()
        except TimeoutError:
            raise HubError("Home Assistant did not answer at that address.") from None
        except (OSError, WebSocketException, ValueError):
            raise HubError("Home Assistant was not found at that address. "
                           "Check that it opens in your browser, or try its IP address.") from None

    def start(self) -> None:
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _open(self) -> ClientConnection:
        ws = await connect(self.url, proxy=None, max_size=None, open_timeout=10)
        try:
            await ws.recv()  # "auth_required"
            await ws.send(json.dumps({"type": "auth", "access_token": self.token}))
            if json.loads(await ws.recv())["type"] != "auth_ok":
                raise HubError("Home Assistant did not accept the token. Create a new one and paste all of it.")
        except BaseException:
            await ws.close()
            raise
        return ws

    async def _run(self) -> None:
        wait = 1
        while True:
            try:
                async with asyncio.timeout(15):
                    self._ws = await self._open()
                reader = asyncio.create_task(self._read(self._ws))
                try:
                    await self.request("subscribe_events", event_type="state_changed")
                    for raw in await self.request("get_states"):
                        self._remember(raw)
                    wait = 1
                    await self._set_status("connected")
                    await reader  # until the connection drops
                finally:
                    reader.cancel()
                    await asyncio.gather(reader, return_exceptions=True)
                    await self._ws.close()
            except HubError as e:
                # A refused token stays refused, and repeated tries can get this computer banned.
                log.warning("Home Assistant: %s", e)
                if not self.keep_trying:
                    await self._set_status("refused")
                    return
            except (OSError, WebSocketException, TimeoutError, DriverError, ValueError, KeyError) as e:
                log.warning("Home Assistant connection lost: %s", e or type(e).__name__)
            self._ws = None
            self.states.clear()
            await self._set_status("unreachable")
            await asyncio.sleep(wait)
            wait = min(wait * 2, 30)

    async def _set_status(self, status: str) -> None:
        if status != self.status:
            self.status = status
            await self._on_status()

    async def _read(self, ws: ClientConnection) -> None:
        try:
            async for text in ws:
                message = json.loads(text)
                if message["type"] == "result":
                    future = self._waiting.pop(message["id"], None)
                    if future and not future.done():
                        if message["success"]:
                            future.set_result(message["result"])
                        else:
                            future.set_exception(DriverError(message["error"].get("message") or "Home Assistant refused."))
                elif message["type"] == "event":
                    raw = message["event"]["data"]["new_state"]
                    entity = message["event"]["data"]["entity_id"]
                    if domain(entity) not in KINDS:
                        continue
                    if raw is None:
                        self.states.pop(entity, None)
                    else:
                        self._remember(raw)
                    async with self._changed:
                        self._changed.notify_all()
                    if self.status == "connected":
                        await self._on_entity(entity)
        finally:
            for future in self._waiting.values():
                if not future.done():
                    future.set_exception(DriverError("The connection to Home Assistant dropped."))
            self._waiting.clear()

    def _remember(self, raw: dict) -> None:
        old = self.states.get(raw["entity_id"])
        if domain(raw["entity_id"]) in KINDS and (old is None or raw["last_updated"] >= old["last_updated"]):
            self.states[raw["entity_id"]] = raw

    async def request(self, type_: str, **fields):
        if self._ws is None:
            raise DriverError("Home Assistant can't be reached.")
        self._next_id += 1
        number = self._next_id
        future = self._waiting[number] = asyncio.get_running_loop().create_future()
        try:
            async with asyncio.timeout(self.CALL_TIMEOUT):
                await self._ws.send(json.dumps({"id": number, "type": type_, **fields}))
                return await future
        except TimeoutError:
            raise DriverError("Home Assistant took too long to answer.") from None
        except WebSocketException:
            raise DriverError("The connection to Home Assistant dropped.") from None
        finally:
            self._waiting.pop(number, None)

    async def send(self, device: dict, changes: dict) -> dict:
        """Driver interface: act, then wait until the device itself reports the change."""
        entity = device["config"]["entity"]
        limits = device["limits"]
        if not available(self.states.get(entity)):
            raise DriverError(f"{device['name']} is not responding.")
        for where, service, data in actions_for(entity, device["state"], limits, changes):
            await self.request("call_service", domain=where, service=service, service_data=data,
                               target={"entity_id": entity})

        def now() -> dict | None:
            raw = self.states.get(entity)
            return state_of(raw, limits, device["state"]) if available(raw) else None

        def done() -> bool:
            state = now()
            return state is not None and matches(state, changes)

        try:
            async with asyncio.timeout(self.CONFIRM_TIMEOUT), self._changed:
                await self._changed.wait_for(done)
        except TimeoutError:
            raise DriverError(f"{device['name']} has not confirmed the change yet.") from None
        return now()

    async def entities(self) -> list[dict]:
        """Everything the dashboard can show, with the Home Assistant area it is in."""
        entries: dict[str, dict] = {}
        device_area: dict[str, str | None] = {}
        areas: dict[str, str] = {}
        try:
            entries = {e["entity_id"]: e for e in await self.request("config/entity_registry/list")}
            device_area = {d["id"]: d["area_id"] for d in await self.request("config/device_registry/list")}
            areas = {a["area_id"]: a["name"] for a in await self.request("config/area_registry/list")}
        except DriverError as e:
            log.warning("Home Assistant areas are not available: %s", e)
        found = []
        for entity, raw in self.states.items():
            entry = entries.get(entity, {})
            if entry.get("entity_category") or entry.get("hidden_by"):
                continue  # a device's own settings, or hidden on purpose
            area = entry.get("area_id") or device_area.get(entry.get("device_id"))
            found.append({
                "entity": entity,
                "name": raw["attributes"].get("friendly_name") or entity,
                "kind": KINDS[domain(entity)],
                "area": areas.get(area),
                "available": available(raw),
            })
        return sorted(found, key=lambda e: (list(KINDS.values()).index(e["kind"]), e["name"].lower()))
