# Troubleshooting

## Docker

**`port is already allocated`**: something else uses 8083. Change the left number in `docker-compose.yml` (`"127.0.0.1:8090:80"`), and open that address instead.

**The page does not open.** `docker compose ps` should say *healthy* within half a minute. If not, `docker compose logs` shows why.

**Only the sample files are there.** Docker sees only folders you give it. On Windows, double-click `choose-folders.cmd`. See [Your own folders](INSTALL.md#your-own-folders).

**My folder is empty in MindSearch.** Check the path in `.env` uses forward slashes, then run `docker compose up -d` again; restarting is not enough for a changed mount. `docker compose exec mindsearch ls /data/library` shows what the container sees. In Docker Desktop, the drive may need sharing under Settings, Resources, File sharing.

**A changed file is not noticed at once.** Windows does not pass change events into containers. MindSearch looks every two minutes (Settings, Indexing), or when you press **Check now**.

**"This address is not allowed" (421).** Open MindSearch as `localhost` or `127.0.0.1`. Other names are refused on purpose.

If using Cloudflare Tunnel, the server rejects the public hostname unless it is explicitly listed in `MINDSEARCH_ALLOWED_HOSTS` in `.env`. MindSearch has no login: only add a hostname behind a Cloudflare Access allow policy, and use a named tunnel on a domain you control. See [Access through Cloudflare Tunnel](INSTALL.md#access-through-cloudflare-tunnel). Quick-tunnel `trycloudflare.com` addresses are temporary and cannot be configured as your Access hostname.

**Building fails while downloading packages.** Usually a proxy or a lost connection. Run the same command again; finished steps are kept.

## Indexing

**A file is under Problems.** The reason is next to it. Common ones: protected by a password, damaged, or larger than the limit in Settings, Indexing.

**A scanned document is not found.** It needs text recognition. Check Settings, Indexing: the option must be on and the right language chosen. Handwriting is not recognised.

**Indexing is slow.** Text recognition takes most of the time, about a second or more per page. In Settings, Performance you can allow more files at once. Search works while indexing.

**The computer is slow while indexing.** Lower the same numbers, or pause.

## Web search

**"SearXNG is not running".** `docker compose ps` should show `searxng` as *healthy*. If not: `docker compose up -d searxng`, and `docker compose logs searxng` for the reason. Meanwhile MindSearch uses open sources.

**"The search engines did not answer", or few results.** Engines sometimes refuse an address for some minutes. The list at the end of the results says which. Wait, or choose another service in Settings, Web search.

**A page cannot be read here.** It may need scripts or a sign-in, or refuse programs. Open the website instead.

**An address in my own network is refused.** On purpose: a link on a website must not reach your router or other devices. Only SearXNG and Ollama may be in your network.

## Graph

**An item sticks to the pointer or the middle.** This was a fault in 1.1 and is [fixed](GRAPH_CAMERA_BUG_FIX.md). If the view turns around one item, a focus is active: press "Stop focusing" or `Esc`.

## Searching

**Only exact words are found.** The models are not downloaded. Settings, Models.

**A file I expect is missing.** Remove the chips under the search field, which are filters read from your words. Then look for the file under Indexing: it may be skipped or have a problem.

**Results in other languages are poor.** The default model knows English. Choose Multilingual E5; stored text is read again, not your files.

## Ask

**It says there is not enough evidence.** That is the intended answer when the files do not contain it. If they do, use the words of the document, or limit the question to one file.

**Ollama is not found from Docker.** See [Installing](INSTALL.md#written-answers-with-ollama-optional): Ollama must listen on `0.0.0.0`.

**Answers take long.** The first one loads the model. A smaller model is faster.

## Desktop app

**"The search service did not start".** The window shows the last lines of `server.log`, which is in `%LOCALAPPDATA%\app.mindsearch.desktop`.

**A blank window on Windows.** The WebView2 runtime is missing or damaged. Install the Evergreen version from Microsoft.

**No tray icon on GNOME.** GNOME hides these unless an AppIndicator extension is installed.

## Start again

Settings, Privacy, The entire index. Or see [Installing](INSTALL.md#start-again-from-nothing).
