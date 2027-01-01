"""Checks what the browser sends. Anything unexpected is rejected."""
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SwitchCommand(Strict):
    on: bool | None = None


class LightCommand(SwitchCommand):
    brightness: int | None = None


class FanCommand(SwitchCommand):
    speed: int | None = None


class AcCommand(SwitchCommand):
    temperature: float | None = None
    mode: str | None = None
    fan: str | None = None


COMMANDS: dict[str, type[SwitchCommand]] = {
    "light": LightCommand, "switch": SwitchCommand, "fan": FanCommand, "ac": AcCommand,
}


def read_command(device: dict, body: dict) -> dict:
    """The requested changes, checked against what this device can do. Raises ValueError."""
    changes = COMMANDS[device["kind"]].model_validate(body).model_dump(exclude_none=True)
    limits = device["limits"]
    if not changes:
        raise ValueError("Nothing to change")
    if "brightness" in changes and not (limits.get("dim") and 1 <= changes["brightness"] <= 100):
        raise ValueError("No such brightness")
    if "speed" in changes and not 1 <= changes["speed"] <= limits["speeds"]:
        raise ValueError("No such speed")
    if "temperature" in changes and not limits["min"] <= changes["temperature"] <= limits["max"]:
        raise ValueError("Temperature out of range")
    if "mode" in changes and changes["mode"] not in limits["modes"]:
        raise ValueError("No such mode")
    if "fan" in changes and changes["fan"] not in limits["fans"]:
        raise ValueError("No such fan setting")
    return changes


Text = Annotated[str, Field(min_length=1, max_length=2000)]


class HubSettings(Strict):
    address: Text
    token: Text


class ChosenDevice(Strict):
    entity: Text
    room: Text
    light: bool = False  # a switch that has a lamp on it
