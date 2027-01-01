import copy

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.plan import Plan, build, overlap


def room(id_, bounds, type_="other", openings=(), **more):
    return {"id": id_, "name": id_.title(), "type": type_, "bounds": bounds, "openings": list(openings), **more}


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(db_path=tmp_path / "t.db")) as c:
        yield c


def test_walls_between_rooms_outside_and_around_a_balcony():
    door = {"type": "door", "side": "e", "at": 1.0, "width": 0.9}
    _, walls, _ = build(Plan.model_validate({"rooms": [
        room("a", [1.0, 1.0, 5.0, 4.0], openings=[door]), room("b", [5.05, 1.0, 8.0, 4.0], openings=[{**door, "side": "w"}]),
        room("c", [1.0, 4.0, 5.0, 5.5], "balcony"),
    ]}))
    inner = [w for w in walls if "outward" not in w and not w.get("rail")]
    assert inner == [{"from": [4, 0], "to": [4, 3], "openings": [{"type": "door", "at": 1.0, "width": 0.9}]}]  # lined up, one door
    assert {"from": [0, 0], "to": [7, 0], "outward": [0, -1], "openings": []} in walls  # one straight wall over both rooms
    assert {"from": [0, 3], "to": [7, 3], "outward": [0, 1], "openings": []} in walls
    assert sorted((w["from"], w["to"]) for w in walls if w.get("rail")) == [([0, 3], [0, 4.5]), ([0, 4.5], [4, 4.5]), ([4, 3], [4, 4.5])]


@pytest.mark.parametrize("kind", ["living", "bedroom", "kitchen", "bathroom", "balcony", "other"])
@pytest.mark.parametrize("w,d", [(0.9, 1.2), (1.5, 2.2), (3, 3), (2.4, 6), (7, 5)])
def test_furniture_stays_inside_and_clear_of_doors(kind, w, d):
    doors = [{"type": "door", "side": s, "at": 0.45, "width": 0.8} for s in "nw"]
    _, _, items = build(Plan.model_validate({"rooms": [room("a", [0, 0, w, d], kind, doors)]}))
    boxes = []
    for f in items:
        x, z = f["at"]
        fw, fd = f["size"] if f["turn"] % 180 == 0 else reversed(f["size"])
        box = [x - fw / 2, z - fd / 2, x + fw / 2, z + fd / 2]
        assert box[0] >= 0 and box[1] >= 0 and box[2] <= w and box[3] <= d
        if f["type"] != "rug":
            assert not any(overlap(box, b) for b in boxes) and not overlap(box, [0.05, 0, 0.85, 0.7])
            boxes.append(box)
    if w == 7:
        assert items


def test_saving_a_plan_keeps_devices_by_room_and_by_name(client):
    sample = client.get("/api/plan").json()
    assert sample["plan"] is None
    plan = copy.deepcopy(sample["sample"])
    plan["rooms"] = [r for r in plan["rooms"] if r["id"] not in ("balcony", "bath")]
    plan["rooms"][1].update(id="new", name="KITCHEN")
    plan["rooms"][0]["bounds"][2] = 5.0
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        assert client.put("/api/plan", json=plan).json() == {"lost": 3}
        house = ws.receive_json()["house"]
    rooms = {r["id"]: r["bounds"] for r in house["rooms"]}
    assert {d["id"]: d["room"] for d in house["devices"]}["kitchen-light"] == "new"
    for d in house["devices"]:
        b = rooms[d["room"]]
        assert b[0] < d["place"][0] < b[2] and b[1] < d["place"][2] < b[3]
    assert [r["name"] for r in client.get("/api/plan").json()["plan"]["rooms"]][1] == "KITCHEN"
    client.delete("/api/hub")
    assert client.get("/api/house").json()["devices"] == []


@pytest.mark.parametrize("rooms,reason", [
    ([room("a", [0, 0, 3, 3]), room("b", [2, 2, 5, 5])], "A and B overlap."),
    ([room("a", [0, 0, 0.2, 3])], "A is too small."),
    ([room("a", [0, 0, 61, 3])], "The house is too big for the plan."),
    ([], "That plan can't be saved."),
    ([room("a", [0, 0, 3, "x"])], "That plan can't be saved."),
])
def test_bad_plans_change_nothing(client, rooms, reason):
    before = client.get("/api/house").json()
    r = client.put("/api/plan", json={"rooms": rooms})
    assert (r.status_code, r.json()["detail"]) == (422, reason)
    assert client.get("/api/house").json() == before


def test_picture_is_kept_and_moves_with_the_house(client):
    picture = {"data": "data:image/jpeg;base64,AAAA", "at": [1.0, 2.0], "size": [10.0, 8.0]}
    assert client.put("/api/plan", json={"rooms": [room("a", [2, 2, 5, 5])], "picture": picture}).status_code == 200
    assert client.get("/api/plan").json()["plan"]["picture"]["at"] == [-1.0, 0.0]
    bad = {**picture, "data": "data:image/svg+xml;base64,AAAA"}
    assert client.put("/api/plan", json={"rooms": [room("a", [2, 2, 5, 5])], "picture": bad}).status_code == 422
