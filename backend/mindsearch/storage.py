"""Consent and persistent mount identities for local desktop volumes."""
import ctypes
import os
import plistlib
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import psutil

BLOCKED = frozenset("""
windows|windows.old|program files|program files (x86)|programdata|applications|library|system|private|volumes|usr|bin|sbin|dev|etc|var|opt|cores|recovery|boot|efi|perflogs|system volume information|appdata|application data|local settings|temp|tmp|cache|caches|trash|recycler|credentials|passwords|keychains|wallets|google chrome|chrome|chromium|firefox|mozilla|bravesoftware|microsoftedge|safari|opera software|user data|tor browser|node_modules|venv|__pycache__|target|lost+found|windowsapps|msocache|config.msi|android|backups.backupdb
""".strip().split("|"))
SECRET = ("password", "credential", "secret", "private_key", "api_key", "recovery key", "seed phrase", "id_rsa", "id_ed25519", "wallet.dat", "login data")


def forbidden(name):
    n = name.casefold()
    return (n.startswith((".", "$", "~")) or n in BLOCKED or any(k in n for k in SECRET)
            or n.endswith((".kdbx", ".kdb", ".pem", ".key", ".p12", ".pfx", ".ovpn", ".icloud", ".app", ".photoslibrary", ".bundle", ".keychain-db")))


def identity(mount):
    if sys.platform == "win32":
        k = ctypes.windll.kernel32
        guid, label, serial = ctypes.create_unicode_buffer(128), ctypes.create_unicode_buffer(262), ctypes.c_ulong()
        if not k.GetVolumeNameForVolumeMountPointW(mount, guid, len(guid)):
            return
        if not k.GetVolumeInformationW(mount, label, len(label), ctypes.byref(serial), None, None, None, 0):
            return
        return f"{guid.value}:{serial.value}", label.value or mount, "Removable" if k.GetDriveTypeW(mount) == 2 else "Fixed"
    if sys.platform == "darwin":
        info = plistlib.loads(subprocess.check_output(["/usr/sbin/diskutil", "info", "-plist", mount], timeout=4))
        if info.get("VolumeUUID") and info.get("MountPoint") == mount:
            return info["VolumeUUID"], info.get("VolumeName") or mount, "Internal" if info.get("Internal") else "External"


def discover():
    for part in psutil.disk_partitions(all=True):
        mount = part.mountpoint
        if sys.platform == "win32":
            if ctypes.windll.kernel32.GetDriveTypeW(mount) not in (2, 3):
                continue
        elif sys.platform != "darwin" or not (mount == "/" or Path(mount).parent == Path("/Volumes")):
            continue
        try:
            ident = identity(mount)
            if ident:
                total, _, free = shutil.disk_usage(mount)
                yield (ident[0], mount, *ident[1:], total, free)
        except (OSError, subprocess.SubprocessError, ValueError, plistlib.InvalidFileException):
            continue


class Storage:
    def __init__(self, core):
        self.core = core
        self.db = core.db
        self.lock = threading.RLock()
        self.next_poll = 0
        self._valid_cache: dict[tuple[int, str], tuple[float, bool]] = {}

    def status(self):
        return dict(enabled=self.db.get_state("auto_storage", False), blocked=sorted(BLOCKED),
                    devices=[dict(r) for r in self.db.all("""
            SELECT v.*, f.paused, f.last_scan_at, f.note,
              (SELECT count(*) FROM files WHERE folder_id=v.folder) AS files
            FROM volumes v LEFT JOIN folders f ON f.id=v.folder ORDER BY online DESC,name""")])

    def poll(self, force=False):
        if not self.core.env.lifeline or time.monotonic() < self.next_poll and not force:
            return
        with self.lock:
            self.next_poll = time.monotonic() + 12
            self.sync(list(discover()))

    def sync(self, devices):
        current = {row[0]: row[1] for row in devices}
        enabled = self.db.get_state("auto_storage", False)
        scan = []
        changed = False
        with self.core.indexer.lock, self.db.tx() as con:
            self._valid_cache.clear()
            for v in con.execute("SELECT * FROM volumes WHERE online").fetchall():
                if current.get(v["uid"]) == v["mount"]:
                    continue
                changed = True
                con.execute("UPDATE volumes SET online=0 WHERE uid=?", (v["uid"],))
                # Release both unique path namespaces, retaining IDs and links.
                if v["folder"]:
                    self.rebase(con, v["folder"], f"offline:{v['folder']}", False)
                self.core.record(con, "disconnected", None, {"volume": v["name"]})
            for uid, mount, name, medium, total, free in devices:
                old = con.execute("SELECT * FROM volumes WHERE uid=?", (uid,)).fetchone()
                arrived = not old or not old["online"]
                if arrived:
                    changed = True
                    self.core.record(con, "connected", None, {"volume": name})
                if arrived or old["free"] // 1048576 != free // 1048576 or old["name"] != name:
                    con.execute("""INSERT INTO volumes(uid,mount,name,medium,total,free,online)
                        VALUES(?,?,?,?,?,?,1) ON CONFLICT(uid) DO UPDATE SET mount=excluded.mount,
                        name=excluded.name,medium=excluded.medium,total=excluded.total,free=excluded.free,online=1""",
                                (uid, mount, name, medium, total, free))
                active = enabled and not (old and old["excluded"])
                fid = old and old["folder"]
                if not fid and active:
                    fid = con.execute("INSERT INTO folders(path,label,added_at,kind) VALUES(?,?,?,'drive')",
                                      (mount, name, time.time())).lastrowid
                    con.execute("UPDATE volumes SET folder=? WHERE uid=?", (fid, uid))
                    scan.append(fid)
                elif fid:
                    if arrived:
                        self.rebase(con, fid, mount, True)
                    paused = con.execute("SELECT paused FROM folders WHERE id=?", (fid,)).fetchone()[0]
                    if paused == active:
                        con.execute("UPDATE folders SET paused=? WHERE id=?", (not active, fid))
                        changed = True
                    if active and (arrived or paused):
                        scan.append(fid)
        for fid in scan:
            self.core.indexer.request_scan(fid)
        if scan or changed:
            self.core.bus.publish("library", {"reason": "folder"})

    @staticmethod
    def rebase(con, fid, root, online):
        con.execute("UPDATE folders SET path=?, available=?, note=? WHERE id=?",
                    (root, online, None if online else "Storage disconnected", fid))
        con.execute("UPDATE files SET path=? || rel_path WHERE folder_id=?", (os.path.join(root, ""), fid))

    def bind(self, fid, root):
        if not self.core.env.lifeline:
            return
        for v in self.db.all("SELECT mount,uid FROM volumes WHERE online ORDER BY length(mount) DESC"):
            mount = Path(v["mount"])
            if mount == root or mount in root.parents:
                self.db.set_state(f"mount_{fid}", [v["uid"], v["mount"]])
                return
        self.db.set_state(f"mount_{fid}", None)

    def valid(self, fid, root):
        row = self.db.one("SELECT uid,mount,online FROM volumes WHERE folder=?", (fid,))
        if not row:
            binding = self.db.get_state(f"mount_{fid}")
            if not binding:
                return True
            row = self.db.one("SELECT uid,mount,online FROM volumes WHERE uid=? AND mount=?", tuple(binding))
            if not row:
                return False
            root = row["mount"]
        if not row["online"] or str(root) != row["mount"]:
            return False
        key = (fid, str(root))
        now = time.monotonic()
        cached = self._valid_cache.get(key)
        if cached and now < cached[0]:
            return cached[1]
        try:
            ident = identity(str(root))
            ok = bool(ident and ident[0] == row["uid"])
        except (OSError, subprocess.SubprocessError, ValueError, plistlib.InvalidFileException):
            ok = False
        # A different disk can occupy the same mount immediately after a swap.
        # Only reuse expensive diskutil checks on internal macOS volumes.
        if ok and ident[2] == "Internal":
            self._valid_cache[key] = (now + 2.0, ok)
        return ok

    def configure(self, enabled=None, uid=None, excluded=None):
        with self.lock:
            if enabled is not None:
                self.db.set_state("auto_storage", enabled)
            if uid and excluded is not None:
                self.db.run("UPDATE volumes SET excluded=? WHERE uid=?", (excluded, uid))
            self.poll(True)
            return self.status()
