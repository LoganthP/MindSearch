# Web search

Version 1.0 and 1.1 had no web search at all. Version 1.2 searches the public internet, keeps those results apart from your files, and says where each one came from.

![Results from the web](images/1.2/web.webp)

## Using it

Choose **My files**, **The web** or **Both** under the search field. The choice is kept in the address, so a search can be bookmarked. "Both" shows two separate lists side by side.

| | |
|---|---|
| Categories | All, news, images, videos, academic, documentation, code, products, technology |
| Filters | Time or exact dates, websites to include or leave out, language, region, safe search, search service, newest first |
| For each result | Open the website, read its text here, copy the address, save, add to a collection, put its text in the library, search only that website or leave it out, find related pages, select two to four and compare what they say |
| While searching | Stop, more results, suggestions from earlier searches, related searches |

**Ask** can answer from your files, from the web, or from both. For the web it searches, reads up to six pages, and quotes or summarises passages with the address of each. If the pages do not answer the question, it says so. The list "Read 5 pages of 34" shows which pages were used and which could not be read, with the reason.

**Watched topics** (Collections, Watched topics) repeat a search at an interval you choose and show only pages that were not there before. None exists until you add one.

## Where results come from

| Service | Key | Covers |
|---|---|---|
| **SearXNG**, in its own container | none | All categories. Asks Google, Bing, DuckDuckGo, Brave and many special sources such as GitHub, arXiv and YouTube |
| **Brave Search** | [yours](https://api-dashboard.search.brave.com) | All but academic, from its own index, with an official API |
| **Tavily** | [yours](https://app.tavily.com) | General, news, academic, documentation, code, technology |
| **Open sources**, built in | none | Wikipedia, MDN, Microsoft Learn, GitHub, Stack Overflow, OpenAlex, Crossref, arXiv, Openverse, Wikimedia Commons, PeerTube, Internet Archive. Good for reference and papers, but not a search of the whole web, and without news and products |

"Best available" takes the first one that is ready, in this order, and the next one if it fails. The page always names the service that answered. If none does, it says why (no key, wrong key, too many requests, not reachable, timed out), and shows nothing else in its place.

Keys can be set in Settings, Web search, or in `.env`. They stay in the database on your computer and are never returned by the API.

MindSearch does not read the result pages of search engines itself. It uses SearXNG's JSON interface and official APIs.

## How a search runs

1. The words and filters are checked and sent to the chosen service. Nothing else is: no file, no file name, no cookie, no address of the page you were on. A test records what is sent and fails if there is more.
2. The same page under several addresses (`www`, `http`, tracking parameters, mobile versions) becomes one result that lists all engines that found it.
3. The reading model on this computer puts the results that fit the words best first. This can be switched off.
4. Dates are shown exactly as the source gave them. "4 hours ago" is turned into a date; a missing date stays missing. For code and packages the date says when it was last updated, and the page says so.
5. "In the title: …" and "Found by 3 engines: …" are facts about that result. There is no invented percentage.

Results are kept in memory for ten minutes, so going back is instant.

| Part | File |
|---|---|
| Fetching with the safety checks below | `backend/mindsearch/web/net.py` |
| Services | `web/providers.py` |
| Order, merging, pictures, cache | `web/service.py` |
| Turning a page into text | `web/extract.py` |
| Saved pages, watched topics | `web/saved.py`, `web/alerts.py` |
| Interface | `frontend/src/components/Web.tsx`, `WebKept.tsx`, `lib/web.ts` |

## Safety

| Risk | What is done |
|---|---|
| A link that leads into your network (SSRF) | The name is looked up first. If any of its addresses is private, local, reserved or a cloud metadata address, it is refused. The connection then goes to exactly the address that was checked, so the name cannot change in between. Certificates are still checked against the name |
| Redirects | At most 5, each checked again |
| Other ports and schemes | Only `http` and `https`, on 80, 443, 8080 and 8443. No user names in addresses |
| Large or slow answers | 6 MB, 18 seconds |
| Scripts on a page | Never run. The page is parsed in a separate process and shown as plain text. The interface has no way to show HTML from a website |
| Pictures and website icons | Fetched and made anew by MindSearch, only for results it found itself. Your browser contacts no other website until you open one |
| Instructions hidden in a page | Treated like text in a file: marked, kept out of quotes, given to a language model only between unguessable markers |
| Paywalls and sign-ins | Not circumvented. The page says that there may be little to read |

SearXNG runs without a published port, without root and without capabilities. It sees its settings file and nothing of yours, and makes a new secret at every start.

## What leaves your computer

| | |
|---|---|
| The words of a web search | To the service, which passes them to its engines |
| The address of a page you read here, save as text, or that Ask reads | To that website |
| The names of websites in the results | To DuckDuckGo's icon service, for the small icons. Can be switched off |
| What you type before pressing Enter | Nothing. Suggestions from the web are off until you turn them on |

Settings, Web search, **Allow web search** switches all of it off at once.

A page you **save** is kept as an address and a description. Its text enters your library only if you choose "Put its text in my library". It is then a Markdown file in MindSearch's own folder, searchable like any other, and goes when you remove the page.

## Limits

- SearXNG depends on other engines, which sometimes refuse for a while. The number that did not answer is shown under the results.
- Pages that build themselves with scripts cannot be read here, only opened.
- Brave and Tavily were tested with wrong keys, which their servers refused as expected, and with recorded answers. **They were not tested with a working key**, because none was available.
- Web search needs MindSearch to reach the internet. In a network with a proxy, set `MINDSEARCH_WEB_PROXY`.
