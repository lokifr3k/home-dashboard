# Home dashboard

A 3D house that controls the devices in your Home Assistant. Home Assistant itself is not changed.
It starts with simulated devices, so nothing real switches until you connect.

## Run it on Windows

1. Install Python 3.11 or newer from https://www.python.org/downloads/windows/ if you don't have it.
2. Right-click the zip file, choose **Extract All**, and open the extracted folder.
3. Double-click `start.bat`. The first run takes about a minute and needs the internet.
4. The dashboard opens at http://localhost:8000. Close the black window to stop it.

If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**.

## Connect Home Assistant

1. In the dashboard, choose **Connect Home Assistant**.
2. Enter the address you use for Home Assistant, such as `192.168.1.20:8123`.
3. In Home Assistant, click your name at the bottom left, open **Security**, and create a
   **Long-lived access token**. Paste it into the dashboard.
4. Pick a room for each device. For a switch that controls a light, tick the box so the room lights up.

The token is stored in `home.db` in this folder. Don't share that file. You can delete the token in
Home Assistant at any time, which cuts the dashboard off.

If `homeassistant.local` is not found, use the IP address. Your router's device list shows it.

## Phone

**From your phone:** use the second address shown in the black window, on the same Wi-Fi. If Windows asks
about network access, allow **Private networks**. There is no login yet, so anyone on your
Wi-Fi can open the dashboard and control the devices you put on it. To keep it on the PC only, run `start.bat --this-pc-only` from a command prompt.

## Use it

- Tap a room to move into it. Tap a device in the house or its tile to switch it.
- To dim a light, drag across its tile, or hold it in the house and slide up or down. Only lights that can dim do this.
- Tap an AC to open its temperature dial.
- The big power button turns every light off. Press it again to bring the same lights back.
- Drag to turn the house, and scroll or pinch to zoom. The square button shows the whole house again.
- The sun or moon button shows the house at another time of day. **Now** follows the clock.
- On a phone, drag the panel up or down.

## Update from an older version

Close the black window, copy the new files over the old ones, and start `start.bat` again.
Keep `home.db`: it holds your connection and your chosen devices.

## Change it

- To draw your own rooms, use **Settings > Draw your house** in the dashboard.
- `backend/sample_house.json` holds the sample rooms, walls, furniture and devices, in metres.
  It is read only when `home.db` does not exist, so delete `home.db` after editing. That also removes the connection.
- `backend/homeassistant.py` is the connection to Home Assistant.
- `frontend/` is the dashboard source. You need Node.js only to change it: `npm install`, then `npm run build`.
- Tests: `pip install pytest httpx`, then `python -m pytest`.
