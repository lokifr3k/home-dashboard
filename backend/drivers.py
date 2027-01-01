"""Drivers carry out commands on devices. Each device names its driver.

`simulated` is below, for the sample house. `homeassistant` is in homeassistant.py.
"""
import asyncio
from typing import Protocol


class DriverError(Exception):
    """The device could not be reached or refused. The text is shown to the person."""


class Driver(Protocol):
    async def send(self, device: dict, changes: dict) -> dict:
        """Apply `changes` and return the values that are now true."""


class SimulatedDriver:
    async def send(self, device: dict, changes: dict) -> dict:
        await asyncio.sleep(0.08)  # about what a real device on Wi-Fi takes
        return changes
