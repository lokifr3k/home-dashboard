"""A small stand-in that speaks the part of the Home Assistant protocol the dashboard uses."""
import asyncio
import json
import threading

from websockets.asyncio.server import serve

TOKEN = "good-token"


def entity(entity_id, state, **attributes):
    return {"entity_id": entity_id, "state": state, "attributes": attributes, "last_updated": "2026-01-01T00:00:00+00:00"}


class FakeHomeAssistant:
    def __init__(self):
        self.states = {e["entity_id"]: e for e in [
            entity("switch.hall", "off", friendly_name="Hall switch"),
            entity("light.kitchen", "on", friendly_name="Kitchen light", supported_color_modes=["brightness"], brightness=255),
            entity("fan.atomberg", "off", friendly_name="Bedroom fan", percentage=33, percentage_step=100 / 6, supported_features=49),
            entity("climate.ac", "off", friendly_name="AC", hvac_modes=["off", "cool", "dry"], min_temp=16, max_temp=30,
                   temperature=24, current_temperature=27.5, fan_modes=["auto", "low"], fan_mode="auto"),
            entity("light.dead", "unavailable", friendly_name="Dead light"),
            entity("sensor.power", "12", friendly_name="Power"),
        ]}
        self.calls, self.logins, self.clients = [], 0, {}
        self.ignore_calls = False
        self.panels = {"lovelace": {}, "ab12cd34_home_dashboard": {"component_name": "app"}}
        self.system_data = {}
        self.clock = 0
        ready = threading.Event()
        threading.Thread(target=lambda: asyncio.run(self._main(ready)), daemon=True).start()
        ready.wait(5)

    async def _main(self, ready):
        self.loop, self.done = asyncio.get_running_loop(), asyncio.Event()
        async with serve(self._client, "127.0.0.1", 0) as server:
            self.port = server.sockets[0].getsockname()[1]
            ready.set()
            await self.done.wait()

    def stop(self):
        self.loop.call_soon_threadsafe(self.done.set)

    def drop_connections(self):
        async def close():
            for ws in list(self.clients):
                await ws.close()
        asyncio.run_coroutine_threadsafe(close(), self.loop).result(5)

    def change(self, entity_id, state=None, **attributes):
        """Something changes in the house itself, such as a wall switch."""
        asyncio.run_coroutine_threadsafe(self._change(entity_id, state, attributes), self.loop).result(5)

    async def _change(self, entity_id, state, attributes):
        self.clock += 1
        old = self.states[entity_id]
        new = {**old, "state": state or old["state"], "attributes": {**old["attributes"], **attributes},
               "last_updated": f"2026-01-01T00:{self.clock // 60:02}:{self.clock % 60:02}+00:00"}
        self.states[entity_id] = new
        for ws, sub in list(self.clients.items()):
            await ws.send(json.dumps({"id": sub, "type": "event", "event": {"data": {"entity_id": entity_id, "new_state": new}}}))

    async def _client(self, ws):
        self.logins += 1
        await ws.send('{"type": "auth_required"}')
        if json.loads(await ws.recv())["access_token"] != TOKEN:
            await ws.send('{"type": "auth_invalid"}')
            return
        await ws.send('{"type": "auth_ok"}')
        try:
            async for text in ws:
                await self._answer(ws, json.loads(text))
        finally:
            self.clients.pop(ws, None)

    async def _answer(self, ws, m):
        result = None
        match m["type"]:
            case "subscribe_events":
                self.clients[ws] = m["id"]
            case "get_panels":
                result = self.panels
            case "frontend/get_system_data":
                result = {"value": self.system_data.get(m["key"])}
            case "frontend/set_system_data":
                self.system_data[m["key"]] = m["value"]
            case "get_states":
                result = list(self.states.values())
            case "config/entity_registry/list":
                result = [{"entity_id": "light.kitchen", "area_id": "k", "device_id": None},
                          {"entity_id": "switch.hall", "entity_category": None, "area_id": None, "device_id": "d1"}]
            case "config/device_registry/list":
                result = [{"id": "d1", "area_id": "l"}]
            case "config/area_registry/list":
                result = [{"area_id": "k", "name": "kitchen"}, {"area_id": "l", "name": "Lobby"}]
            case "call_service":
                self.calls.append((m["service"], m["target"]["entity_id"], m["service_data"]))
                if not self.ignore_calls:
                    await self._act(m["service"], m["target"]["entity_id"], m["service_data"])
        await ws.send(json.dumps({"id": m["id"], "type": "result", "success": True, "result": result}))

    async def _act(self, service, entity_id, data):
        match service:
            case "turn_on" | "turn_off":
                level = {"brightness": round(data["brightness_pct"] * 2.55)} if "brightness_pct" in data else {}
                await self._change(entity_id, service[5:], level)
            case "set_hvac_mode":
                await self._change(entity_id, data["hvac_mode"], {})
            case _:
                await self._change(entity_id, None, data)
