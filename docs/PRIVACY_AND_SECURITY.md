# Desktop privacy notes

The current desktop build is described in [the README](../README.md) and [verification report](DESKTOP_VERIFICATION.md). Earlier notes below refer to the previous architecture. This build can index all eligible local drives after opt-in. Optional hosted generation can send the question and retrieved evidence to an external model when confirmed. Search keys use system credential storage. Existing database snapshots may contain old keys. The application does not encrypt the entire search index or backups.

## Historical notes

# Privacy and security

## What leaves your computer

Your files never do. The internet is used only for what you ask for.

| Connection | When |
|---|---|
| huggingface.co | You press Download for a model. Only the model files are requested |
| The chosen search service (SearXNG and the engines it asks, Brave, Tavily, or open sources) | You search the web, ask the web, or watch a topic. The words, language, region and filters are sent |
| A website | You read or save a page here, or Ask reads it for an answer. Pictures in web results come from their websites, fetched by MindSearch, not by your browser |
| icons.duckduckgo.com | Icons of websites in the results. It sees their names. Can be switched off |
| Your Ollama address | You connect one and ask a question. The question and the retrieved passages go there. Only addresses on your computer or private network are accepted, and Ollama's cloud models are recognised and not offered |

There is no account, no telemetry, no update check and no web font. Automated tests open the main pages and fail if anything else is requested, and record what a web search sends. "Allow web search" in Settings switches all web use off.

**Version 1.0.0 did not fully keep this promise.** ONNX Runtime, the Microsoft library that runs the models, has its own usage reports, and they were on. They describe the computer (system, processor, memory, a device number, the version of the library) and are meant for `mobile.events.data.microsoft.com`. The report that was inspected held nothing from any file. Whether any were sent from a given computer is not known. Since 1.1.0 they are switched off before the library loads, again after it has loaded, and in the Docker image, and a test fails if they come back.

## What is stored

Everything is in the data folder (Settings, About shows where): the text of your files, vectors, thumbnails, names found in them, search history, activity, collections and conversations. **It is not encrypted.** Whoever can read your files can read the index. Turn on BitLocker, FileVault or LUKS if the computer could be lost.

You can switch off search history and activity, delete each kind of data, or delete the whole index in Settings, Privacy. Removing a folder deletes what was stored about it. None of this touches the original files.

The text of earlier versions of a file is not kept unless you turn that on.

Once a day a copy of the database is made in the same folder, and three are kept. Deleting history, conversations or the index deletes older copies that still contain them.

Keys for search services are stored in the database, or read from `.env`. The API says only whether there is one.

## What is covered on the screen

Files that seem to contain card numbers, Aadhaar, PAN or social security numbers, IBANs, account numbers, passwords or secret keys are covered in small pictures and search results, and ask before their preview is shown. This is meant against glances, not against people who use your computer. It works by patterns and can miss some or cover too much.

## What MindSearch does to your files

It reads them. There is no code that writes to, renames, moves or deletes a file in your library, and in Docker the folder is mounted read-only. A test compares every byte and time of a library before and after indexing.

Files are never run. In the desktop app, "Open file" hands the file to the program you use for it; scripts and data files go to a text editor, because on Windows opening a script would start it.

## Protection against others

| Risk | What is done |
|---|---|
| Other computers | The server listens on 127.0.0.1 only. The Docker port is published on 127.0.0.1 |
| A website you visit calling the local server | Requests must carry a header that a browser does not send across sites, foreign origins are refused, and there is no CORS permission |
| DNS rebinding | Only the names localhost and 127.0.0.1 are answered |
| Reading arbitrary files through the API | Files are addressed by number, never by path, and the path is checked again to be inside a library folder |
| Links that lead out of a folder | Not followed by default, and never out of the folder |
| A web address that leads into your network | Every address of the name must be public, the connection goes to the address that was checked, and every redirect is checked again. See [Web search](WEB_SEARCH_IMPLEMENTATION.md#safety) |
| Hostile web pages | Fetched without cookies, parsed in a separate process, shown as plain text. Scripts never run |
| Damaged or hostile documents | Read in separate processes with limits on time, memory, pixels and size |
| ZIP bombs and unsafe names | Limits on entries, size, ratio and depth. Archives are read in memory and never unpacked |
| Hostile HTML, SVG, Markdown | Shown as text or in a cleaned form, under a strict content security policy. XML entities are disabled |
| Instructions hidden in a document or web page | Marked, kept out of quotes, and given to a language model only as text between unguessable markers |
| Tampered models | Fixed revisions with SHA-256 checksums written in the code |
| The containers themselves | Run without root, without capabilities, on a read-only file system. SearXNG has no port on your computer and sees none of your data |

Hidden instructions deserve an honest note: no filter catches them all, and a small language model can be fooled. The damage is limited because the model can do nothing but write text, and its citations are checked. Read the source before you rely on an answer.

Other programs running under your own account can call the local server, just as they can read your files.

## Licences

MindSearch's direct dependencies are under permissive licences, with one exception: **PyMuPDF, which reads PDFs, is AGPL-3.0** (or commercial). Using MindSearch yourself is unaffected. If you distribute it, or offer it to others over a network, the AGPL asks you to provide the source of the whole application, or you need a licence from Artifex. Replacing it means changing `extract/office.py`, `preview.py` and `worker.py`.
