"""Picks a spot in a room for each device until the person's own floor plan says better."""

# Per kind: height, and where in the room as a share of its depth.
SPOTS = {"light": (2.1, 0.5), "fan": (2.15, 0.7), "switch": (0.9, 0.85)}


def place(kind: str, bounds: list[float], index: int, total: int, walls: list[dict]) -> list[float]:
    """[x, height, z], and for an AC also the way it faces in degrees."""
    x0, z0, x1, z1 = bounds
    share = (index + 1) / (total + 1)
    along_x, along_z = x0 + (x1 - x0) * share, z0 + (z1 - z0) * share
    if kind == "ac":
        # On an outer wall if there is one, because inner walls are drawn cut low.
        def outer(x: float, z: float, outward: list[int]) -> bool:
            return any(w.get("outward") == outward and w["from"][0] <= x <= w["to"][0] and w["from"][1] <= z <= w["to"][1]
                       for w in walls)

        if not outer(along_x, z0, [0, -1]) and outer(x0, along_z, [-1, 0]):
            spot = [x0 + 0.24, 2.2, along_z, 90]
        elif not outer(along_x, z0, [0, -1]) and outer(x1, along_z, [1, 0]):
            spot = [x1 - 0.24, 2.2, along_z, -90]
        elif not outer(along_x, z0, [0, -1]) and outer(along_x, z1, [0, 1]):
            spot = [along_x, 2.2, z1 - 0.24, 180]
        else:
            spot = [along_x, 2.2, z0 + 0.24, 0]
    else:
        height, depth = SPOTS[kind]
        spot = [along_x, height, z0 + (z1 - z0) * depth]
    return [round(v, 2) for v in spot]


def place_at(kind: str, bounds: list[float], at: list[float]) -> list[float]:
    """Where the person put it, kept inside the room. An AC goes to the nearest wall."""
    x0, z0, x1, z1 = bounds
    x, z = min(max(x0 + at[0], x0 + 0.1), x1 - 0.1), min(max(z0 + at[1], z0 + 0.1), z1 - 0.1)
    if kind != "ac":
        return [round(x, 2), SPOTS[kind][0], round(z, 2)]
    spot = min((z - z0, [x, 2.2, z0 + 0.24, 0]), (x - x0, [x0 + 0.24, 2.2, z, 90]),
               (x1 - x, [x1 - 0.24, 2.2, z, -90]), (z1 - z, [x, 2.2, z1 - 0.24, 180]))[1]
    return [round(v, 2) for v in spot]
