# MindSearch desktop verification

Test host was Windows 11 x64, build 26300. The machine was also compiling dependencies and running other tests, so timing results include resource contention.

## Scope and architecture

Inspected the Tauri manifests, capability files, command handlers, platform crates, frontend structure, SQLite dependencies and release workflows of [IconMorph](https://github.com/LoganthP/IconMorph) and [ClipMorph](https://github.com/LoganthP/ClipMorph). MindSearch follows their shell, restricted command, background work, local persistence, and per-platform packaging patterns. It retains its existing Python extraction, indexing, SQLite, LanceDB and inference stack. This remains a hybrid Rust and Python desktop application. The private loopback process is started and stopped by Tauri. Browser-based test fixtures do not represent a deployment requirement.

## Observed results

| Check | Evidence |
|---|---|
| Windows discovery | Read the Windows system volume label, volume GUID, serial number and capacity. The fresh desktop database contained one connected volume, automatic indexing disabled and zero folders. No whole personal drive was indexed. |
| Desktop startup | Built an optimized Rust shell and started it with a temporary data directory. The native window and its bundled process were present. Health, library and search responded. An imported project README was indexed and returned by local search. |
| Live web | A public query for SQLite through the open sources adapter returned Wikipedia results, including the SQLite article. No personal file content or API keys were used for that test. |
| Storage tests | Four tests passed. Simulated replacement at the same mount, disconnection, restart, restoration of the original file ID, exclusions, non-destructive removal, manual selection, indexed hierarchy and native credential boundaries. Credential calls used a test double. |
| Frontend | TypeScript check and Vite production build passed. Vitest passed all 25 tests with one worker. Parallel workers initially timed out. |
| Interactive graph | Edge with software WebGL, using the sample library. Seven of eleven scenarios passed initially. Three timed out under load and the constellation had no optional embeddings. Added a text similarity fallback, raised test timeouts and reran those cases plus the new mid-flight cancellation regression. All twelve distinct scenarios passed across runs. The constellation used 54 text points and left out 50 images. |
| Graph behavior | Covered selection, deselection, orbit, zoom, pan, focus, cancelling jumps, explicit pin and unpin, dragging, pointer cancellation, touch, 2D/3D transitions, presentation and constellation. Tests assert world coordinates independently of camera movement. |
| Backend | Full rerun passed 168 tests with 106 skipped and one optional PySocks dependency warning. The focused test suite passed five tests separately, including two that also ran in the full suite. A simulated hosted answer confirmed the question and scoped evidence were included and the prior conversation, unrelated document and absolute path were omitted. |
| Packaging | Unsigned Windows x64 NSIS setup, 327,517,936 bytes. 7-Zip extracted all 14,171 entries successfully. The extracted engine started twice, returned one local and ten live web results for SQLite, retained the combined history and indexed README on restart and shut down cleanly. Repeat run returned exit code 0 with engine startup times of 4.67 and 3.89 seconds. This test did not execute setup. |

Artifact SHA-256 is `EEAABD25A90DC95F3B2A342C147B557D56AD0D6BAF304776F3C5351A44E0FC01`. The setup executable and checksum are in `releases/`. To repeat the engine check against an extracted installer, run `python scripts/smoke_runtime.py PATH_TO_EXTRACTED_SERVER`. This uses a new temporary database and makes a live web query for SQLite.

## Indexing measurement

Run `.venv/Scripts/python scripts/measure_index.py` from the workspace. This creates a temporary directory, simulates the mount identity, and processes real text files with two workers. The 1,000 files contain 250 distinct bodies. No transformer models were installed. Peak memory is sampled total working set across the engine and its children. Shared memory can be counted multiple times. The reported CPU seconds are sampled process times, not elapsed seconds or a percentage.

| Pass | Elapsed seconds | CPU seconds | Peak MiB | Index bytes | Search ms |
|---|---:|---:|---:|---:|---:|
| Initial | 76.16 | 23.80 | 182.0 | 7,865,120 | 228.5 |
| Unchanged | 0.97 | 0.23 | 184.5 | 7,865,120 | 146.1 |

Both passes reported 1,000 indexed files and 250 unique contents. These measurements exclude WebView2 and desktop shell memory, model downloads, model inference and OCR. They do not establish whole-drive throughput or memory bounds.

## Release gaps

- No macOS host or signing credentials were available. The Apple Silicon and Intel workflows, disk image, bundled interpreter permissions, Keychain, privacy prompts, signing and notarization need validation on Macs. There is no sandbox bookmark implementation or signed updater feed.
- Physical hot-plug, USB, external HDD and SSD, SD, secondary partition, protected volume, cloud placeholder and changed drive letter tests remain outstanding. Detection polls at 12-second intervals. Short-lived changes may be missed. Network drives are not automatically enrolled. Windows reports fixed or removable storage, not the physical bus or hardware model.
- The drive scan collects metadata in memory before committing a folder. Very large volumes and busy filesystems may cause high memory use and repeated scanning. The filesystem watcher is supplemented by periodic reconciliation.
- Searchable data and backups are not encrypted by MindSearch. The native vault is used for newly configured desktop provider keys. Old database snapshots may contain legacy credentials. Name-based exclusions cannot guarantee the absence of sensitive content. The loopback API trusts local processes and is not a security boundary against other local applications.
- The tests did not exercise real Brave, Tavily, OpenAI or Mistral credentials, native password prompts, login launch behavior, downloaded ONNX models, live Ollama or bundled OCR. Tesseract was unavailable at build time. The sample run indexed 104 of 109 files with four failures and one unsupported item. The failures were the intentionally broken PDF and DOCX, empty text file and invalid PNG. The unsupported file was a firmware binary.
- The Windows installer is unsigned. The build used Tauri?s generated NSIS template refreshed with current frontend and engine files via scripts/rebundle_windows.py and zlib compression. NSIS warned about an unused Skip function and an unset choowHowToInstall language string. Automatic approval review blocked preparation of a combined silent setup and uninstall smoke test. Neither setup execution nor uninstallation has been validated. Verify both on a clean Windows test system before distribution.
- Legacy deployment files and older documentation remain in the source tree. The app and desktop workflows do not use those services.
