"""Picks a spot in a room for each device until the person's own floor plan says better."""

# Per kind: height, and where in the room as a share of its depth.
SPOTS = {"light": (2.1, 0.5), "fan": (2.15, 0.7), "switch": (0.9, 0.85)}


def place(kind: str, bounds: list[float], index: int, total: int, house: list[float]) -> list[float]:
    """[x, height, z], and for an AC also the way it faces in degrees. `house` is the outline of the whole plan."""
    x0, z0, x1, z1 = bounds
    share = (index + 1) / (total + 1)
    along_x, along_z = x0 + (x1 - x0) * share, z0 + (z1 - z0) * share
    if kind == "ac":
        # On an outer wall if there is one, because inner walls are drawn cut low.
        if z0 > house[1] and x0 == house[0]:
            spot = [x0 + 0.24, 2.2, along_z, 90]
        elif z0 > house[1] and x1 == house[2]:
            spot = [x1 - 0.24, 2.2, along_z, -90]
        else:
            spot = [along_x, 2.2, z0 + 0.24, 0]
    else:
        height, depth = SPOTS[kind]
        spot = [along_x, height, z0 + (z1 - z0) * depth]
    return [round(v, 2) for v in spot]
