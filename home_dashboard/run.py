"""Starts the dashboard. Usage: python run.py [--port 8000] [--open] [--this-pc-only]"""
import argparse
import os
import socket
import sys
import threading
import webbrowser
from pathlib import Path

import uvicorn

from backend.app import create_app


def lan_address() -> str | None:
    """This computer's address on the home network. Sends nothing."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.168.255.255", 9))
            return s.getsockname()[0]
        except OSError:
            return None


def main() -> None:
    if token := os.environ.get("SUPERVISOR_TOKEN"):  # started by Home Assistant, as an app
        app = create_app(db_path=Path("/data/home.db"), app_token=token)
        uvicorn.run(app, host="0.0.0.0", port=8099, log_level="info", access_log=False, timeout_graceful_shutdown=3)
        return
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--open", action="store_true", help="open the dashboard in the browser")
    parser.add_argument("--this-pc-only", action="store_true", help="do not let phones and tablets connect")
    args = parser.parse_args()
    host = "127.0.0.1" if args.this_pc_only else "0.0.0.0"

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(1)
        if probe.connect_ex(("127.0.0.1", args.port)) == 0:
            sys.exit(f"Port {args.port} is already in use. The dashboard may be running in another window.\n"
                     f"To use another port: python run.py --open --port {args.port + 1}")

    local = f"http://localhost:{args.port}"
    print(f"\n  Dashboard on this computer:  {local}")
    if not args.this_pc_only and (ip := lan_address()):
        print(f"  From a phone on your Wi-Fi:  http://{ip}:{args.port}")
    print("  To stop it, press Ctrl+C or close this window.\n", flush=True)
    if args.open:
        threading.Timer(1.5, webbrowser.open, [local]).start()
    uvicorn.run(create_app(), host=host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
