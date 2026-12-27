"""Rebuild a Windows installer after UI and engine edits using the existing
Tauri-generated NSIS template. Requires an unchanged Rust executable, runtime,
dependencies, Tauri config and icons. Run npm run build in frontend first.
"""
import os
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
release = root / "desktop/src-tauri/target/release"
stage = release / "nsis/x64"
installer = release / "bundle/nsis/MindSearch_1.2.0_x64-setup.exe"
script = (stage / "installer.nsi").read_text(encoding="utf-8")
for prefix, source in [(r"server\python\Lib\site-packages\mindsearch", root / "backend/mindsearch"),
                       (r"server\web", root / "frontend/dist")]:
    files = [p for p in source.rglob("*") if p.is_file() and "__pycache__" not in p.parts]
    assert files and all('"' not in str(p) and '$' not in str(p) for p in files)
    for command in ('File /a "/oname=', 'Delete "$INSTDIR\\'):
        lines = script.splitlines()
        old = [i for i, line in enumerate(lines) if line.strip().startswith(command + prefix + '\\')]
        assert old and len(old) == old[-1] - old[0] + 1
        new = []
        for path in files:
            dest = Path(prefix) / path.relative_to(source)
            if command.startswith('File'):
                new.append(f'    File /a "/oname={dest}" "{path}"')
            else:
                new.append(f'    Delete "$INSTDIR\\{dest}"')
        lines[old[0]:old[-1]+1] = new
        script = "\n".join(lines)
script = script.replace('!define OUTFILE "nsis-output.exe"', f'!define OUTFILE "{installer}"')
script = script.replace('SetCompressor /SOLID "lzma"', 'SetCompressor /SOLID zlib')
target = stage / "refresh.nsi"
target.write_text(script, encoding="utf8")
compiler = max((Path(os.environ["LOCALAPPDATA"]) / "tauri").glob("NSIS-*/makensis.exe"))
subprocess.run([compiler, "-INPUTCHARSET", "UTF8", "-OUTPUTCHARSET", "UTF8", "-V2", target], check=True)
print(installer, installer.stat().st_size)
