# Home 3D

A simple 3D house that shows and controls the devices in Home Assistant.

## Install on Home Assistant OS

1. Go to **Settings > Apps** and press **Install app**.
2. Open the menu at the top right, choose **Repositories**, and add this repository's address.
3. Find **Home 3D** in the list and press **Install**. A Raspberry Pi needs a few minutes the first time.
4. Turn on **Show in sidebar** and press **Start**.

How to use it: [home_dashboard/DOCS.md](home_dashboard/DOCS.md).
To run it on a Windows PC instead: [home_dashboard/README.md](home_dashboard/README.md).

## Release a new version

After changing `frontend/`, run `npm run build` there, because the built files in `web/` are what gets installed.
Then raise `version` in `home_dashboard/config.yaml` and add a line to `CHANGELOG.md`.
Home Assistant offers the update after it next checks the repository.

## License

[MIT](LICENSE)

The open source parts it uses keep their own licenses, listed in
[THIRD_PARTY_LICENSES.txt](home_dashboard/THIRD_PARTY_LICENSES.txt).
