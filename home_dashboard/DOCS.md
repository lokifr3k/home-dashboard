# Home 3D

## Start

1. On the **Info** tab, turn on **Start on boot** and **Show in sidebar**, then press **Start**.
2. Open **Home 3D** in the sidebar. It shows a sample house at first.
3. Press **Choose devices** and pick a room for each device you want to see.
   For a switch that controls a light, tick the box so the room lights up.

There is nothing to connect and no token to make. Everyone who can log in to your
Home Assistant can open the dashboard and control the devices on it.

## Draw your house

1. Open **Settings** (the gear) and choose **Draw your house**.
2. Drag out a room, choose what kind it is, and type its width and length. Feet work too, such as `11'6`.
3. Add its doors and windows, and drag them along the wall to the right spot.
4. Press **Add room** for the next one. Rooms that touch share a wall.
5. Press **Save**. Furniture is added for you, and you can change it in each room.

### Furniture and lights

Tap a room and choose **Furniture and lights**. Press a piece to add it, then drag it into place.
Tap a piece to turn it, resize it, colour it or remove it. The thick edge is its back.
The round icons are the lights and devices in that room. Drag them to where they really are, then press **Save**.

### Lift room and balcony

Choose **Lift room** as the kind of room for the hall next to a lift. It gets a lift door.
Choose **Balcony** for a terrace with a railing. Tick the sides that have a full wall.
A light shows there once you choose it for that room under **Choose devices**.

### More

For an L-shaped room, draw two rooms side by side and put **No wall** between them.
To trace a plan, choose **Trace a picture**, then mark one length that you know.
The plan and the picture stay in Home Assistant and are part of its backups.
Devices stay in a room that keeps its name. Devices in a room you delete become hidden, and you can choose them again.

## Open it first

At the bottom of **Settings** (the gear), tick **Show Home 3D first, for everyone in the home**.
It needs Home Assistant 2026.2 or later. Untick it to get the earlier first page back.
If another page still opens first, open your Home Assistant profile and set your dashboard to the system default.

## Use it

- Tap the tag button to hide or show the room names. You can still tap a room while they are hidden.
  To hide only one name, tap that room under **Draw your house** and untick **Show name in the 3D view**.
- Tap a room to move into it. Tap a device, or its tile, to switch it.
- Hold a light in the house and slide up or down to dim it, or drag across its tile.
- Tap an AC to open its temperature dial.
- The big power button turns every light off. Press it again to bring the same lights back.

## Update

Home Assistant shows an update when there is a new version. Press **Update** on the app's page.
Your chosen devices are kept, and they are part of Home Assistant's backups.

## If something is wrong

- The **Log** tab shows what happened.
- An AC or a fan that works only through a script or a remote is not listed yet.
