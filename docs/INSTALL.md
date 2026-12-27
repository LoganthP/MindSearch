# Installing MindSearch

## Windows 10 and 11

Build from the workspace with `python scripts/build_desktop.py` or use a verified x64 NSIS release from the publisher. Run the setup executable, follow its prompts and launch MindSearch from Start. WebView2 is required. Setup may need the network to obtain that runtime. The private search engine and Python dependencies are part of the installer. Allow extra space for extracted data, model downloads, thumbnails and backups.

An unsigned development artifact requires independent trust verification before distribution. Windows Settings > Apps lists the installed application. Back up the local application data before uninstalling and review any option to remove application data.

## macOS

The build workflow targets Apple Silicon and Intel separately. A signed and notarized release requires Apple developer credentials and validation on the target Mac. For a verified release, open the matching disk image and drag MindSearch to Applications. Allow file and removable volume access only as needed. Denied paths may remain unavailable. Never disable platform protection to make indexing work.

## Indexing and permissions

Discovery reads local volume information at launch. Review the list on My Library, exclude drives you do not want and enable automatic indexing if appropriate. To restrict discovery to particular directories, leave that option off and add only those locations. The tray menu controls background operation, pause and quit. Launch at login is optional.

The engine stores content in the application's local data directory. Windows uses `%LOCALAPPDATA%\app.mindsearch.desktop` and macOS uses the application support directory for the bundle identifier. Logs include `server.log`. Wait for the first cold start before attempting to reopen the application. The local process binds to loopback and exits with the desktop shell.

## Diagnostics

- Search is available without downloaded models. Model downloads improve semantic retrieval, reranking and visual search. OCR needs a local Tesseract installation or a build that bundles it.
- The device panel shows the last known capacity of offline volumes. Results remain searchable while disconnected. Reconnect the original volume to open files.
- Global exclusions are managed in Settings and folder rules in Indexing. A paused index retains existing data. Exclude a device before removing its index if you do not want it scanned again.
- Offline devices and permission denials can produce incomplete libraries. Inspect failed and skipped files in Indexing.
- Web search and hosted answer generation depend on provider availability. No API key is needed to browse previously indexed local content.

See [verification](DESKTOP_VERIFICATION.md) for known limitations before distributing this build.
