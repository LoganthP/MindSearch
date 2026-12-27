"""Command line: serve (default), models, index, reset."""

from __future__ import annotations

import argparse
import json
import logging
import multiprocessing
import os
import sys
import threading
import time


class JsonFormatter(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        d = {"time": self.formatTime(r, "%Y-%m-%dT%H:%M:%S%z"), "level": r.levelname, "logger": r.name, "message": r.getMessage()}
        if r.exc_info:
            d["error"] = self.formatException(r.exc_info)
        return json.dumps(d)


def setup_logging(level: str, as_json: bool) -> None:
    h = logging.StreamHandler()
    h.setFormatter(JsonFormatter() if as_json else logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s"))
    logging.basicConfig(level=level.upper(), handlers=[h], force=True)
    for noisy in ("httpx", "httpcore", "watchdog", "uvicorn.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def _wait_for_eof() -> None:
    """Return when the other end of our stdin is closed."""
    if sys.platform != "win32":
        while os.read(0, 1024):
            pass
        return
    # A read that waits on this pipe would block every DLL that looks at the
    # standard handles while loading, and with it the whole process. So peek.
    import ctypes
    import msvcrt

    peek = ctypes.WinDLL("kernel32", use_last_error=True).PeekNamedPipe
    peek.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    handle = msvcrt.get_osfhandle(0)
    while peek(handle, None, 0, None, None, None):
        time.sleep(0.25)
    if ctypes.get_last_error() != 109:  # anything but "the pipe has been ended"
        logging.getLogger("mindsearch").warning("Cannot follow the desktop shell (error %s)", ctypes.get_last_error())
        threading.Event().wait()


def _follow_shell(server) -> None:
    """Exit with the desktop shell, even if it was ended abruptly."""
    try:
        _wait_for_eof()
    except OSError:
        pass
    server.should_exit = True


def main() -> None:
    multiprocessing.freeze_support()
    from .config import env

    ap = argparse.ArgumentParser(prog="mindsearch")
    sub = ap.add_subparsers(dest="cmd")
    sv = sub.add_parser("serve", help="run the application")
    sv.add_argument("--port", type=int)
    m = sub.add_parser("models", help="list or download the local models")
    m.add_argument("--download", nargs="*", metavar="ID", help="download these models, or the recommended set")
    m.add_argument("--yes", action="store_true", help="agree to download from huggingface.co")
    r = sub.add_parser("reset", help="delete the index; original files are not touched")
    r.add_argument("--yes", action="store_true")
    a = ap.parse_args()
    e = env()
    setup_logging(e.log_level, e.log_json)

    if a.cmd == "models":
        from .models import REGISTRY, Download, ModelManager

        mm = ModelManager(e.models_path)
        if a.download is not None:
            ids = a.download or [x.id for x in REGISTRY.values() if x.recommended]
            size = sum(REGISTRY[i].size for i in ids if not mm.installed(i))
            print(f"{len(ids)} model(s), {size / 1e6:.0f} MB, from huggingface.co")
            if not a.yes and input("Download now? [y/N] ").strip().lower() != "y":
                sys.exit("Nothing was downloaded")
            for i in ids:
                if not mm.installed(i):
                    mm.download(REGISTRY[i], Download(i, REGISTRY[i].size))
                print(f"  {i}: ready")
        else:
            for x in mm.status():
                print(f"{'installed' if x['installed'] else 'available':<10} {x['id']:<24} {x['size'] / 1e6:6.0f} MB  {x['license']:<10} {x['purpose']}")
        return
    if a.cmd == "reset":
        if not a.yes and input("Delete the MindSearch index, history and collections? Your files are not touched. [y/N] ").strip().lower() != "y":
            sys.exit("Nothing was deleted")
        from .core import Core

        c = Core(e)
        c.reset_index()
        c.db.set_state("library_added", False)
        c.stop()
        print("The index was deleted. Restart MindSearch to index again.")
        return

    import uvicorn

    from .api import create_app

    app = create_app(e)

    class Server(uvicorn.Server):
        async def shutdown(self, sockets=None):
            app.state.core.bus.close()  # otherwise open windows hold it back
            await super().shutdown(sockets)

    cfg = uvicorn.Config(app, host=e.host, port=getattr(a, "port", None) or e.port, log_config=None, access_log=False, timeout_graceful_shutdown=5, server_header=False)
    server = Server(cfg)
    if e.lifeline:
        threading.Thread(target=_follow_shell, args=(server,), daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
