import sqlite3
import time

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app, is_home_address
from backend.homeassistant import HomeAssistant, HubError, websocket_url
from tests.fake_home_assistant import TOKEN, FakeHomeAssistant


@pytest.fixture
def ha():
    fake = FakeHomeAssistant()
    yield fake
    fake.stop()


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        yield c


def until(check, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if value := check():
            return value
        time.sleep(0.03)
    raise AssertionError("did not happen in time")


def connect(client, ha, token=TOKEN):
    r = client.post("/api/hub", json={"address": f"127.0.0.1:{ha.port}", "token": token})
    if r.status_code == 200:
        until(lambda: client.get("/api/house").json()["hub"]["status"] == "connected")
    return r


def choose(client, *entities):
    r = client.put("/api/hub/devices", json=[{"entity": e, "room": "living"} for e in entities])
    assert r.status_code == 200, r.text


def saved_connection(folder):
    with sqlite3.connect(folder / "t.db") as db:
        return db.execute("SELECT value FROM settings").fetchone()


def device(client, id_):
    return next(d for d in client.get("/api/house").json()["devices"] if d["id"] == id_)


@pytest.mark.parametrize("typed,url", [
    ("homeassistant.local", "ws://homeassistant.local:8123/api/websocket"),
    (" 192.168.1.5:8123 ", "ws://192.168.1.5:8123/api/websocket"),
    ("http://pi:80/lovelace/0", "ws://pi:80/api/websocket"),
    ("https://ha.example.com", "wss://ha.example.com/api/websocket"),
])
def test_addresses_as_people_type_them(typed, url):
    assert websocket_url(typed) == url


@pytest.mark.parametrize("typed", ["", "ftp://x", "pi:port", "http://"])
def test_bad_addresses(typed):
    with pytest.raises(HubError):
        websocket_url(typed)


def test_wrong_token_and_wrong_address_are_explained_and_not_saved(client, ha, tmp_path):
    r = connect(client, ha, token="wrong")
    assert r.status_code == 400 and "token" in r.json()["detail"]
    r = client.post("/api/hub", json={"address": "127.0.0.1:1", "token": TOKEN})
    assert r.status_code == 400 and "not found" in r.json()["detail"]
    assert client.get("/api/house").json()["hub"]["status"] == "none"
    assert saved_connection(tmp_path) is None


def test_token_never_leaves_the_server(client, ha):
    replies = [connect(client, ha), client.get("/api/house"), client.get("/api/hub/entities")]
    assert not any(TOKEN in r.text for r in replies)


def test_entities_are_offered_with_a_suggested_room(client, ha):
    connect(client, ha)
    found = {e["entity"]: e for e in client.get("/api/hub/entities").json()}
    assert "sensor.power" not in found
    assert found["light.kitchen"]["room"] == "kitchen"
    assert found["switch.hall"]["area"] == "Lobby" and found["switch.hall"]["room"] is None
    assert found["light.dead"]["available"] is False


def test_switch_that_controls_a_light(client, ha):
    connect(client, ha)
    client.put("/api/hub/devices", json=[{"entity": "switch.hall", "room": "living", "light": True}])
    assert device(client, "switch.hall")["kind"] == "light"
    assert client.post("/api/devices/switch.hall", json={"on": True}).json()["state"] == {"on": True}
    assert ha.calls == [("turn_on", "switch.hall", {})]


def test_fan_speed_is_its_own_action(client, ha):
    """The Atomberg integration ignores a speed given together with turn_on."""
    connect(client, ha)
    choose(client, "fan.atomberg")
    r = client.post("/api/devices/fan.atomberg", json={"on": True, "speed": 4})
    assert r.json()["state"] == {"on": True, "speed": 4}
    assert ha.calls == [("turn_on", "fan.atomberg", {}), ("set_percentage", "fan.atomberg", {"percentage": 66})]


def test_every_fan_speed_survives_the_round_trip(client, ha):
    connect(client, ha)
    choose(client, "fan.atomberg")
    for speed in range(1, 7):
        assert client.post("/api/devices/fan.atomberg", json={"on": True, "speed": speed}).json()["state"]["speed"] == speed
    assert client.post("/api/devices/fan.atomberg", json={"speed": 7}).status_code == 422


def test_ac(client, ha):
    connect(client, ha)
    choose(client, "climate.ac")
    post = lambda body: client.post("/api/devices/climate.ac", json=body)
    assert post({"on": True}).json()["state"]["mode"] == "cool"
    assert post({"mode": "dry"}).json()["state"]["mode"] == "dry"
    assert post({"temperature": 21}).json()["state"]["temperature"] == 21
    assert post({"on": False}).json()["state"] == {"on": False, "mode": "dry", "temperature": 21, "fan": "auto", "room": 27.5}
    assert post({"on": True}).json()["state"]["mode"] == "dry"  # comes back as it was
    assert post({"mode": "heat"}).status_code == 422 and post({"temperature": 31}).status_code == 422


def test_brightness(client, ha):
    connect(client, ha)
    choose(client, "light.kitchen", "switch.hall")
    for level in (1, 33, 80, 100):
        r = client.post("/api/devices/light.kitchen", json={"on": True, "brightness": level})
        assert r.json()["state"] == {"on": True, "brightness": level}
    assert client.post("/api/devices/light.kitchen", json={"brightness": 0}).status_code == 422
    assert client.post("/api/devices/switch.hall", json={"brightness": 50}).status_code == 422


def test_update_keeps_connection_and_devices(tmp_path, ha):
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        connect(c, ha)
        choose(c, "switch.hall")
    with sqlite3.connect(tmp_path / "t.db") as db:
        db.execute("UPDATE house SET plan = '{}'")
        db.execute("PRAGMA user_version = 2")
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        house = c.get("/api/house").json()
        assert house["walls"] and [d["id"] for d in house["devices"]] == ["switch.hall"]
        until(lambda: device(c, "switch.hall")["available"])


def test_changes_made_elsewhere_show_up(client, ha):
    connect(client, ha)
    choose(client, "light.kitchen")
    ha.change("light.kitchen", "off")
    until(lambda: device(client, "light.kitchen")["state"]["on"] is False)
    ha.change("light.kitchen", "unavailable")
    until(lambda: not device(client, "light.kitchen")["available"])
    assert client.post("/api/devices/light.kitchen", json={"on": True}).status_code == 502


def test_no_confirmation_is_an_error(client, ha, monkeypatch):
    monkeypatch.setattr(HomeAssistant, "CONFIRM_TIMEOUT", 0.2)
    connect(client, ha)
    choose(client, "switch.hall")
    ha.ignore_calls = True
    r = client.post("/api/devices/switch.hall", json={"on": True})
    assert r.status_code == 502 and "not confirmed" in r.json()["detail"]
    assert device(client, "switch.hall")["state"]["on"] is False


def test_reconnects_and_catches_up(client, ha):
    connect(client, ha)
    choose(client, "light.kitchen")
    ha.drop_connections()
    until(lambda: not device(client, "light.kitchen")["available"])
    ha.change("light.kitchen", "off")
    until(lambda: device(client, "light.kitchen")["available"])
    assert device(client, "light.kitchen")["state"]["on"] is False


def test_remembers_after_restart_and_forgets_when_asked(tmp_path, ha):
    db = tmp_path / "t.db"
    with TestClient(create_app(db_path=db)) as c:
        connect(c, ha)
        choose(c, "light.kitchen")
    with TestClient(create_app(db_path=db)) as c:
        until(lambda: device(c, "light.kitchen")["available"])
        c.delete("/api/hub")
        assert len(c.get("/api/house").json()["devices"]) == 10
        assert saved_connection(tmp_path) is None


def test_refused_token_is_not_retried(client, ha, monkeypatch):
    connect(client, ha)
    monkeypatch.setattr("tests.fake_home_assistant.TOKEN", "changed")
    ha.drop_connections()
    until(lambda: client.get("/api/house").json()["hub"]["status"] == "refused")
    count = ha.logins
    time.sleep(1.5)
    assert ha.logins == count


def test_only_home_addresses_may_use_the_dashboard(client):
    assert is_home_address("192.168.1.20:8000") and is_home_address("localhost:8000") and is_home_address("pi.local")
    assert is_home_address("[::1]:8000") and not is_home_address("evil.example:8000") and not is_home_address(None)
    assert client.get("/api/house", headers={"host": "evil.example"}).status_code == 403


# Running as a Home Assistant app

def test_app_connects_by_itself_and_only_opens_through_home_assistant(tmp_path, ha):
    app = create_app(db_path=tmp_path / "t.db", app_token=TOKEN, app_hub=f"ws://127.0.0.1:{ha.port}/core/websocket")
    with TestClient(app, client=("172.30.32.2", 50000), base_url="https://my-house.example.com") as c:
        until(lambda: c.get("/api/house").json()["hub"] == {"address": "Home Assistant", "status": "connected", "builtin": True})
        choose(c, "light.kitchen")
        assert c.post("/api/devices/light.kitchen", json={"on": False}).status_code == 200
        assert c.post("/api/hub", json={"address": "other", "token": "x"}).status_code == 409
        assert c.delete("/api/hub").status_code == 409
        assert saved_connection(tmp_path) is None  # the token is not written down
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "house"
        other = TestClient(app, client=("172.30.33.5", 50000), base_url="http://localhost")
        assert other.get("/api/house").status_code == 403


def test_app_keeps_trying_while_home_assistant_starts(tmp_path, ha):
    app = create_app(db_path=tmp_path / "t.db", app_token="not-yet", app_hub=f"ws://127.0.0.1:{ha.port}/core/websocket")
    with TestClient(app, client=("172.30.32.2", 50000)) as c:
        until(lambda: c.get("/api/house").json()["hub"]["status"] == "unreachable")
        until(lambda: ha.logins >= 2)


def test_app_can_open_first_and_go_back(tmp_path, ha):
    slug = "ab12cd34_home_dashboard"
    app = create_app(db_path=tmp_path / "t.db", app_token=TOKEN, app_hub=f"ws://127.0.0.1:{ha.port}/core/websocket", app_slug=slug)
    with TestClient(app, client=("172.30.32.2", 50000)) as c:
        until(lambda: c.get("/api/house").json()["hub"]["status"] == "connected")
        assert c.get("/api/start").json() == {"first": False, "path": f"/{slug}"}
        ha.system_data["core"] = {"default_panel": "lovelace", "other": 1}
        for _ in range(2):  # asking twice must not forget what was first before
            assert c.put("/api/start", json={"first": True}).json()["first"] is True
        assert ha.system_data["core"] == {"default_panel": slug, "other": 1}
        assert c.put("/api/start", json={"first": False}).json()["first"] is False
        assert ha.system_data["core"] == {"default_panel": "lovelace", "other": 1}
        ha.system_data.clear()
        c.put("/api/start", json={"first": True})
        c.put("/api/start", json={"first": False})
        assert ha.system_data["core"] == {}
        del ha.panels[slug]
        assert c.put("/api/start", json={"first": True}).status_code == 409


def test_opening_first_is_only_for_the_app(client):
    assert client.get("/api/start").status_code == 409
