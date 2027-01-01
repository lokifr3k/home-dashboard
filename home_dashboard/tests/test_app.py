import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.drivers import DriverError, SimulatedDriver


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        yield c


def state(client, device_id):
    return next(d for d in client.get("/api/house").json()["devices"] if d["id"] == device_id)["state"]


def test_devices_sit_inside_their_rooms(client):
    house = client.get("/api/house").json()
    rooms = {r["id"]: r["bounds"] for r in house["rooms"]}
    for d in house["devices"]:
        x0, z0, x1, z1 = rooms[d["room"]]
        assert x0 < d["place"][0] < x1 and z0 < d["place"][2] < z1, d["id"]


def test_command_keeps_other_values(client):
    r = client.post("/api/devices/living-fan", json={"on": False})
    assert r.json()["state"] == {"on": False, "speed": 3}
    client.post("/api/devices/living-fan", json={"on": True, "speed": 6})
    assert state(client, "living-fan") == {"on": True, "speed": 6}


@pytest.mark.parametrize("device,body", [
    ("living-fan", {"speed": 7}), ("living-fan", {"speed": 0}), ("bed1-ac", {"temperature": 15}),
    ("bed1-ac", {"mode": "heat"}), ("living-light", {"speed": 2}), ("living-light", {"on": "yes"}), ("living-light", {}),
])
def test_bad_commands_are_rejected(client, device, body):
    before = state(client, device)
    assert client.post(f"/api/devices/{device}", json=body).status_code == 422
    assert state(client, device) == before


def test_unknown_device(client):
    assert client.post("/api/devices/nope", json={"on": True}).status_code == 404


def test_other_websites_cannot_send_commands(client):
    r = client.post("/api/devices/living-light", json={"on": False}, headers={"origin": "http://evil.example"})
    assert r.status_code == 403
    assert state(client, "living-light")["on"] is True


def test_live_updates_reach_other_screens(client):
    with client.websocket_connect("/ws") as ws:
        assert len(ws.receive_json()["house"]["devices"]) == 10
        client.post("/api/devices/bed1-ac", json={"temperature": 21})
        update = ws.receive_json()
        assert update["device"]["state"]["temperature"] == 21 and update["device"]["rev"] == 1


def test_state_survives_restart(tmp_path):
    db = tmp_path / "t.db"
    with TestClient(create_app(db_path=db)) as c:
        c.post("/api/devices/kitchen-light", json={"on": True})
    with TestClient(create_app(db_path=db)) as c:
        assert state(c, "kitchen-light")["on"] is True


def test_unreachable_device_reports_failure(client, monkeypatch):
    async def fail(self, device, changes):
        raise DriverError("No answer")
    monkeypatch.setattr(SimulatedDriver, "send", fail)
    r = client.post("/api/devices/living-light", json={"on": False})
    assert r.status_code == 502 and r.json()["detail"] == "No answer"
    assert state(client, "living-light")["on"] is True


def test_database_from_step_1_is_replaced(tmp_path):
    import sqlite3
    db = sqlite3.connect(tmp_path / "t.db")
    db.executescript("CREATE TABLE house (id, name, plan); CREATE TABLE rooms (id); CREATE TABLE devices (id, room);"
                     "INSERT INTO house VALUES (1, 'Old', '{}');")
    db.close()
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        assert len(c.get("/api/house").json()["devices"]) == 10


def test_browsers_do_not_keep_an_old_page(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("page")
    (web / "assets" / "a-1.js").write_text("code")
    with TestClient(create_app(db_path=tmp_path / "t.db", web_path=web)) as c:
        assert c.get("/").headers["cache-control"] == "no-cache"
        assert "immutable" in c.get("/assets/a-1.js").headers["cache-control"]
        assert c.get("/assets/gone.js").headers["cache-control"] == "no-cache"
