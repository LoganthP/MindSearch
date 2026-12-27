"""Inject MindSearch's custom NSIS wizard pages (Screens 2 & 3) and repackage Setup.exe."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES_NSH = ROOT / "desktop" / "src-tauri" / "nsis" / "mindsearch-pages.nsh"


def find_makensis() -> Path:
    local = Path(os.environ.get("LOCALAPPDATA", "")) / "tauri" / "NSIS" / "makensis.exe"
    if local.exists():
        return local
    found = shutil.which("makensis")
    if found:
        return Path(found)
    sys.exit("Could not find makensis.exe")


def inject_pages(nsi_path: Path) -> None:
    text = nsi_path.read_text(encoding="utf-8")
    marker = '!insertmacro MUI_PAGE_WELCOME'
    include_line = f'!include "{PAGES_NSH}"'
    page_block = (
        f'{marker}\n\n'
        '; MindSearch custom instruction wizard screens (Screens 2 & 3)\n'
        f'{include_line}\n'
        'Page custom PageMindSearchFeatures\n'
        'Page custom PageMindSearchBeforeInstall\n'
    )
    if include_line in text:
        print("Custom pages already injected in", nsi_path)
        return
    if marker not in text:
        sys.exit(f"Could not find {marker!r} in {nsi_path}")
    # Also ensure MUI_HEADERIMAGE_RIGHT is applied cleanly without conflict
    nsi_path.write_text(text.replace(marker, page_block, 1), encoding="utf-8")
    print("Injected Screens 2 & 3 into", nsi_path)


def main() -> None:
    target_dir = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "desktop" / "src-tauri" / "target"))
    nsis_dir = target_dir / "release" / "nsis" / "x64"
    nsi_path = nsis_dir / "installer.nsi"
    if not nsi_path.exists():
        sys.exit(f"Missing {nsi_path}; run tauri build first")
    inject_pages(nsi_path)
    makensis = find_makensis()
    print(f"Running {makensis} /V2 installer.nsi ...")
    subprocess.run([str(makensis), "/V2", "installer.nsi"], cwd=nsis_dir, check=True)
    out_exe = nsis_dir / "nsis-output.exe"
    bundle_dir = target_dir / "release" / "bundle" / "nsis"
    bundle_dir.mkdir(parents=True, exist_ok=True)
    version = "1.2.2"
    final_bundle = bundle_dir / f"MindSearch_{version}_x64-setup.exe"
    shutil.move(str(out_exe), str(final_bundle))
    releases = ROOT / "releases"
    releases.mkdir(exist_ok=True)
    release_exe = releases / final_bundle.name
    shutil.copy2(final_bundle, release_exe)
    digest = hashlib.sha256(release_exe.read_bytes()).hexdigest().upper()
    (releases / f"{release_exe.name}.sha256").write_text(f"{digest}  {release_exe.name}\n", encoding="ascii")
    print(f"Built branded 6-screen installer: {release_exe} ({release_exe.stat().st_size:,} bytes)")
    print(f"SHA256: {digest}")


if __name__ == "__main__":
    main()
