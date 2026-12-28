<div align="center">

<img src="assets/banner.svg" alt="MindSearch. Find anything you have saved, by describing it." width="100%"/>

<p><a href="https://loganthp.github.io/MindSearch/">Website</a> · <a href="https://github.com/LoganthP/MindSearch/releases/latest/download/MindSearch-Setup.exe">Download latest Windows installer (.exe, x64)</a> · <a href="https://github.com/LoganthP/MindSearch/releases/download/v1.2.3/MindSearch-Setup.exe">Windows v1.2.3 (.exe)</a> · <a href="https://github.com/LoganthP/MindSearch/releases">All releases</a></p>

<a href="#-quick-start">
  <img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=600&size=21&pause=1000&color=5893FF&center=true&vCenter=true&width=820&lines=Search+your+files+by+what+they+mean.;Describe+a+photo+and+find+it.;Ask+a+question%2C+get+the+page+it+came+from.;Walk+through+your+files+in+3D.;The+index+stays+on+your+computer." alt="Search by meaning, find photos by description, ask with sources, explore in 3D"/>
</a>

<br/>

<img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri 2"/>
<img src="https://img.shields.io/badge/Rust-1.80+-B7410E?style=for-the-badge&logo=rust&logoColor=white" alt="Rust 1.80+"/>
<img src="https://img.shields.io/badge/Python-3.12-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.12"/>
<img src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI"/>
<img src="https://img.shields.io/badge/SQLite-FTS5-003B57?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite FTS5"/>
<br/>
<img src="https://img.shields.io/badge/LanceDB-vectors-5E44DA?style=for-the-badge" alt="LanceDB"/>
<img src="https://img.shields.io/badge/ONNX_Runtime-local_models-005CED?style=for-the-badge&logo=onnx&logoColor=white" alt="ONNX Runtime"/>
<img src="https://img.shields.io/badge/Tesseract-OCR-4B5D7A?style=for-the-badge" alt="Tesseract OCR"/>
<img src="https://img.shields.io/badge/Ollama-optional-1B1F27?style=for-the-badge&logo=ollama&logoColor=white" alt="Ollama, optional"/>
<br/>
<img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19"/>
<img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 7"/>
<img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 8"/>
<img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4"/>
<img src="https://img.shields.io/badge/Three.js-0.188-000000?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js 0.188"/>
<br/>
<img src="https://img.shields.io/badge/TanStack_Query-5-FF4154?style=for-the-badge&logo=reactquery&logoColor=white" alt="TanStack Query 5"/>
<img src="https://img.shields.io/badge/pytest-0A9EDC?style=for-the-badge&logo=pytest&logoColor=white" alt="pytest"/>
<img src="https://img.shields.io/badge/Vitest-5-6E9F18?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest 5"/>
<img src="https://img.shields.io/badge/Playwright-2EAD33?style=for-the-badge&logo=playwright&logoColor=white" alt="Playwright"/>

<br/><br/>

[**⚡ Quick start**](#-quick-start) &nbsp;·&nbsp;
[**✨ Features**](#-features) &nbsp;·&nbsp;
[**🧱 Architecture**](#-architecture) &nbsp;·&nbsp;
[**🧰 Tech stack**](#-tech-stack) &nbsp;·&nbsp;
[**📦 Build**](#-build-the-desktop-app) &nbsp;·&nbsp;
[**🔐 Privacy**](#-privacy-and-security) &nbsp;·&nbsp;
[**🩹 Troubleshooting**](#-troubleshooting) &nbsp;·&nbsp;
[**📚 Docs**](#-documentation)

</div>

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧭 About

<img src="assets/logo.svg" align="right" width="112" alt="MindSearch logo"/>

**MindSearch** is a desktop app that finds your files by what they are about. You remember "the PDF about wind turbines near homes" and not what you called it, so that is what you type. It reads documents, code, spreadsheets, slides, scans and photos, and shows which file fits, where in the file, and why.

It can also answer questions with the source beside every quote, connect files that share people and topics, and lay out your whole library in 3D.

The index, the search engine and the models run on your own computer. There is no account and no server to set up. The internet is used only when you search the web, download a model, or choose a hosted language model.

<br clear="right"/>

<div align="center">
  <img src="assets/screens/graph.webp" alt="The 3D knowledge graph with the topic Renewable energy selected and the passages that prove each connection" width="92%"/>
  <br/><br/>
  <img src="assets/pipeline.svg" alt="Look, read, recognise, understand, connect, find" width="100%"/>
</div>

<img src="assets/divider.svg" width="100%" alt=""/>

## ✨ Features

<table>
<tr>
<td width="33%" valign="top">

### 🔎 Search

By meaning, by exact words, by file name and by what a picture shows, all at once. Filters are read from your sentence. Every result says why it is there.

</td>
<td width="33%" valign="top">

### 💬 Ask

Answers quoted from your files, with file and page. Works without a language model. Connect Ollama, or OpenAI or Mistral with your own key, for written answers.

</td>
<td width="33%" valign="top">

### 🖼️ Visual search

Describe a photo or drop in an example. Finds look-alikes, screenshots, diagrams, and text inside scans.

</td>
</tr>
<tr>
<td valign="top">

### 🌌 Knowledge graph

Topics, people, projects and files in 3D or 2D. Find the path between two items, compare them, and read the passage behind each connection.

</td>
<td valign="top">

### ✴️ Constellation and Explore

Similar files stand close together. A topic explorer and a feed point out hidden links and near-duplicates.

</td>
<td valign="top">

### 🌐 Web search

Your files, the web, or both side by side. Works without a key through open sources. Pages can be read in the app, saved and compared.

</td>
</tr>
<tr>
<td valign="top">

### 💾 My Library

Lists the connected drives and indexes them if you agree. Files on a disk you unplugged stay searchable.

</td>
<td valign="top">

### 🗂️ Collections and Timeline

Group files without moving them. See what you worked on day by day.

</td>
<td valign="top">

### 📤 Export

Answers, results, collections and reports as Markdown, text, JSON, CSV, Excel, PDF or Word, depending on the page. The graph as PNG or SVG.

</td>
</tr>
</table>

### 📸 Screenshots

All screenshots show the real app with the files in [`sample-library`](sample-library).

<table>
<tr>
<td width="50%"><img src="assets/screens/results.webp" alt="Search results with the reason for each result"/><p align="center"><b>Search</b></p></td>
<td width="50%"><img src="assets/screens/ask.webp" alt="An answer quoted from a PDF, with its source"/><p align="center"><b>Ask</b></p></td>
</tr>
<tr>
<td><img src="assets/screens/constellation.webp" alt="All files in space, similar ones close together"/><p align="center"><b>Constellation</b></p></td>
<td><img src="assets/screens/explore.webp" alt="Explore, with the topic explorer"/><p align="center"><b>Explore</b></p></td>
</tr>
</table>

<details>
<summary><b>More screenshots</b></summary>

<br/>

| Start page | Start page, light theme |
| :---: | :---: |
| <img src="assets/screens/home.webp" alt="Start page"/> | <img src="assets/screens/home-light.webp" alt="Start page in the light theme"/> |
| **Visual search** | **Timeline** |
| <img src="assets/screens/visual.webp" alt="Visual search for a bridge"/> | <img src="assets/screens/timeline.webp" alt="Timeline"/> |

</details>

### 📄 What it reads

| Kind | Formats |
| --- | --- |
| **Documents** | PDF, DOCX, DOC, RTF, TXT, Markdown |
| **Slides and sheets** | PPTX, PPT, XLSX, XLS, CSV |
| **Pictures** | PNG, JPG, WEBP, BMP, TIFF |
| **Web and data** | HTML, JSON, XML, YAML |
| **Code** | Python, JavaScript, TypeScript, Java, C, C++, Go, Rust, SQL, CSS |
| **Archives** | ZIP, including the supported files inside |

<img src="assets/divider.svg" width="100%" alt=""/>

## ⚡ Quick start

[Download MindSearch v1.2.3 for Windows 10 or 11 (x64)](https://github.com/LoganthP/MindSearch/releases/download/v1.2.3/MindSearch-Setup.exe). Run the unsigned installer and follow the setup wizard, then continue to First steps. You can check the SHA256 on the [v1.2.3 release](https://github.com/LoganthP/MindSearch/releases/tag/v1.2.3). To run from source, follow the instructions below or [build the installer](#-build-the-desktop-app) yourself.

### What you need

| Tool | Version | For |
| --- | --- | --- |
| [Git](https://git-scm.com/downloads) | any | Getting the code |
| [Node.js](https://nodejs.org) | 24 | The interface |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | current | Python 3.12 and its packages. It downloads Python if you do not have it |
| [Tesseract](https://tesseract-ocr.github.io/tessdoc/Installation.html) | 5, optional | Reading text in scans and pictures |

### 1. Get the code

```sh
git clone https://github.com/LoganthP/MindSearch.git
cd MindSearch
```

### 2. Install and build

**Windows PowerShell**

```powershell
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r backend\requirements.lock
cd frontend
npm ci
npm run build
cd ..
```

**macOS**

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r backend/requirements.lock
cd frontend
npm ci
npm run build
cd ..
```

### 3. Start it

<table>
<tr><th>Windows PowerShell</th><th>macOS</th></tr>
<tr>
<td valign="top">

```powershell
$env:PYTHONPATH = "backend"
$env:MINDSEARCH_STATIC_DIR = "frontend\dist"
.venv\Scripts\python.exe -m mindsearch serve
```

</td>
<td valign="top">

```sh
PYTHONPATH=backend \
MINDSEARCH_STATIC_DIR=frontend/dist \
.venv/bin/python -m mindsearch serve
```

</td>
</tr>
</table>

Open **http://127.0.0.1:8083**. Stop it with <kbd>Ctrl</kbd> <kbd>C</kbd>.

> [!NOTE]
> Started this way, MindSearch runs in your browser. Finding drives by itself, the tray icon and the native file dialogs belong to the desktop app.

### First steps

1. **Add files.** Go to **Indexing** and choose **Add a folder**. To try it safely, take the `sample-library` folder of this repository. In the desktop app you can also open **My Library**, exclude the drives you do not want, and switch on automatic indexing for the rest.
2. **Download the models.** Go to **Settings → AI models**. Without them, search finds words and file names. With them it finds meaning and pictures. The four recommended ones are about 314 MB together.
3. **Search.** Describe what you remember, such as *how to protect a blockchain network*.

> [!IMPORTANT]
> Automatic indexing covers every drive you have not excluded, also ones you connect later. Leave it off if you only want certain folders.

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧱 Architecture

One app, two parts. A small Rust shell owns the window, the tray and the dialogs. It starts a private Python engine that answers on this computer only, and stops it on exit.

```mermaid
flowchart TB
    subgraph SH["Desktop shell"]
        T["Tauri 2, Rust<br/>window, tray, file dialogs"] --> U["React interface<br/>search, ask, graph, library"]
    end
    subgraph EN["Python engine, on 127.0.0.1 only"]
        A["FastAPI<br/>host and origin checks"]
        A --> X["Indexer<br/>queue, workers, OCR"]
        A --> Q["Search, Ask, Graph<br/>ranking and citations"]
        A --> W["Web<br/>search and page reader"]
        X & Q --> M["ONNX Runtime<br/>local models"]
    end
    U --> A
    F[["Your files<br/>only read"]]
    S[("SQLite and LanceDB<br/>text, words, vectors, history")]
    L{{"Ollama, OpenAI, Mistral<br/>optional"}}
    N{{"Search services<br/>and websites"}}
    X --> F
    X & Q --> S
    Q -.-> L
    W -.-> N

    classDef ui fill:#dde7fe,stroke:#2255d6,color:#0f172a
    classDef core fill:#d2eef5,stroke:#03718a,color:#0b2a31
    classDef store fill:#0f1625,stroke:#3ad4f0,color:#ecf0fa
    classDef out fill:#fce6d6,stroke:#a8480e,color:#3d2116
    class T,U ui
    class A,Q,X,W,M core
    class F,S store
    class N,L out
```

Dotted lines leave the engine only when you use that function.

### From a file to an answer

```mermaid
flowchart LR
    A["Folder or drive"] --> B{"New or<br/>changed?"}
    B -- no --> Z["Leave it"]
    B -- yes --> C["Hash<br/>SHA-256"]
    C --> D{"Contents<br/>known?"}
    D -- "yes, a copy or a move" --> H
    D -- no --> E["Extract text<br/>in a separate process"]
    E --> O["OCR for scans<br/>and pictures"]
    O --> P["Passages<br/>and vectors"]
    P --> H["Searchable"]
    H --> K["Linked in<br/>the graph"]
    E -. "damaged or locked" .-> R["Listed under<br/>Problems"]

    classDef a fill:#dde7fe,stroke:#2255d6,color:#0f172a
    classDef b fill:#eae5fe,stroke:#5e44da,color:#1b1e4b
    classDef c fill:#d2eef5,stroke:#03718a,color:#0b2a31
    classDef e fill:#fce4e6,stroke:#be2a39,color:#3e1b26
    class A,B,C,D,Z a
    class E,O,P b
    class H,K c
    class R e
```

The queue is stored on disk. After a pause, a crash or a power cut it carries on where it stopped.

### How a search is ranked

```mermaid
flowchart LR
    Q["Your sentence"] --> R["Read hints<br/>type, date, size, colour"]
    R --> A["Meaning<br/>vectors"]
    R --> B["Words<br/>FTS5, BM25"]
    R --> C["File names"]
    R --> D["Pictures<br/>CLIP"]
    A & B & C & D --> F["Merge the lists<br/>reciprocal rank fusion"]
    F --> G["Read the best<br/>passages again"]
    G --> H["Results<br/>with reasons"]

    classDef a fill:#dde7fe,stroke:#2255d6,color:#0f172a
    classDef b fill:#eae5fe,stroke:#5e44da,color:#1b1e4b
    classDef c fill:#d2eef5,stroke:#03718a,color:#0b2a31
    class Q,R a
    class A,B,C,D b
    class F,G,H c
```

### Asking a question

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant App
    participant Engine
    participant Index as Your index
    participant LLM as Language model (optional)

    You->>App: Ask a question about your files
    App->>Engine: Question and where to look
    Engine->>Index: Find the best passages
    alt Not enough evidence
        Engine-->>App: Says so, and does not guess
    else Quotes only, the default
        Engine-->>App: The sentences that answer it, with file and page
    else Ollama on your computer or network
        Engine->>LLM: Question and passages
        LLM-->>Engine: Written answer
        Engine->>Engine: Check the citations
        Engine-->>App: Answer with sources
    else OpenAI or Mistral
        App->>You: Confirm this question may be sent
        You->>App: Yes
        Engine->>LLM: Question and chosen passages
        LLM-->>Engine: Written answer
        Engine-->>App: Answer with sources
    end
```

### What happens to a drive

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Listed: found
    Listed --> Indexed: you agree
    Listed --> Excluded: you exclude it
    Indexed --> Excluded: removed
    Excluded --> Indexed: included
    Indexed --> Offline: unplugged
    Offline --> Indexed: back
```

An offline drive stays searchable. When it comes back, its changes are read.

A drive is recognised by its identity and not by its letter, so another disk at the same place is not mistaken for it.

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧰 Tech stack

| Layer | Technology | What it does here |
| --- | --- | --- |
| **Desktop shell** | Tauri 2, Rust | Window, tray, dialogs, launch at login, life of the engine |
| **Engine** | Python 3.12, FastAPI, Uvicorn, Pydantic | Local API and live updates |
| **Text index** | SQLite with FTS5 | Files, passages, graph, history, settings |
| **Vectors** | LanceDB, PyArrow | Search by meaning and by picture |
| **Models** | ONNX Runtime, Tokenizers | Runs all local models on the processor |
| **Readers** | PyMuPDF, python-docx, python-pptx, openpyxl, xlrd, Beautiful Soup, Pillow | Take the text out of files |
| **OCR** | Tesseract | Scans, screenshots, photos of text |
| **Watching** | watchdog, psutil | Changed files and connected drives |
| **Web** | HTTPX, Trafilatura | Web search and reading pages |
| **Keys** | keyring | Windows Credential Manager, macOS Keychain |
| **Interface** | React 19, TypeScript 7, Vite 8, React Router 7 | Pages and navigation |
| **Look and motion** | Tailwind CSS 4, Motion 15, Lucide, Schibsted Grotesk | Dark, light and system theme |
| **State** | TanStack Query 5, TanStack Virtual 3, Zustand 5 | Caching, long lists, interface state |
| **Graph** | Three.js 0.188, d3-force-3d, Sigma 3, Graphology | 3D and 2D graph, constellation |
| **Tests** | pytest, Vitest 5, Playwright | Engine, units, whole app in a browser |
| **Packaging** | NSIS, DMG, GitHub Actions | Installers for Windows and macOS |

### Local models

They are optional and are downloaded from Hugging Face when you ask for them.

| Model | For | Size | Recommended |
| --- | --- | ---: | :---: |
| `all-minilm-l6-v2` | Meaning of English text | 24 MB | ✅ |
| `clip-vit-b32` | What pictures show | 156 MB | ✅ |
| `ms-marco-minilm-l6` | Reading the best results again | 24 MB | ✅ |
| `bert-base-ner` | People, organisations, places | 110 MB | ✅ |
| `bge-small-en-v1.5` | Another model for English | 35 MB | |
| `multilingual-e5-small` | About 100 languages, such as Hindi, Tamil, Telugu and Kannada | 135 MB | |

<img src="assets/divider.svg" width="100%" alt=""/>

## 📦 Build the desktop app

The result is an installer with its own Python inside. People who use it need neither Python nor Node.js.

**You also need**, besides the [tools above](#what-you-need):

| Windows | macOS |
| --- | --- |
| [Rust](https://rustup.rs), stable | [Rust](https://rustup.rs), stable |
| Visual Studio Build Tools with **Desktop development with C++** | Xcode command line tools: `xcode-select --install` |
| WebView2, part of Windows 11 | |

Then, in the main folder, after [step 2](#2-install-and-build):

<table>
<tr><th>Windows PowerShell</th><th>macOS</th></tr>
<tr>
<td>

```powershell
.venv\Scripts\python.exe scripts\build_desktop.py
```

</td>
<td>

```sh
.venv/bin/python scripts/build_desktop.py
```

</td>
</tr>
</table>

You will find the installer in `desktop/src-tauri/target/release/bundle`, under `nsis` or `dmg`.

| Option | What it does |
| --- | --- |
| `--skip-bundle` | Updates only the app code. Quicker, once a full build exists |
| `--bundle-only` | Prepares the files without compiling the shell |
| `--windows-from-linux` | Builds the Windows installer on Linux |
| `TESSERACT_DIR` (variable) | Folder of a Tesseract to include |

**On GitHub:** both workflows in [`.github/workflows`](.github/workflows) run by hand from the **Actions** tab, or when you push a tag such as `v1.2.0`. The installers are attached to the run as artifacts. To publish a new Windows version, run **MindSearch windows** on `main` with **Publish Windows release** checked. This creates a release for the version in `desktop/src-tauri/tauri.conf.json` after tests and packaging succeed. Existing versions are preserved.

> [!WARNING]
> The installers are not signed, so Windows SmartScreen or macOS Gatekeeper may warn. The macOS build has not been tested on a Mac yet. What has been checked is in [docs/DESKTOP_VERIFICATION.md](docs/DESKTOP_VERIFICATION.md).

<img src="assets/divider.svg" width="100%" alt=""/>

## 🔧 Configuration

Almost everything is on the **Settings** page. These environment variables are for running from source. MindSearch does not read a `.env` file.

| Variable | Default | Meaning |
| --- | --- | --- |
| `MINDSEARCH_PORT` | `8083` | Port on this computer |
| `MINDSEARCH_STATIC_DIR` | none | Folder of the built interface |
| `MINDSEARCH_DATA_DIR` | see below | Where the index is kept |
| `MINDSEARCH_MODELS_DIR` | `models` in the data folder | Where models are kept |
| `MINDSEARCH_OLLAMA_URL` | `http://127.0.0.1:11434` | Address of Ollama |
| `MINDSEARCH_SEARXNG_URL` | none | Your own SearXNG, if you have one |
| `MINDSEARCH_LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING` or `ERROR` |

| Data folder | Windows | macOS |
| --- | --- | --- |
| **Desktop app** | `%LOCALAPPDATA%\app.mindsearch.desktop` | `~/Library/Application Support/app.mindsearch.desktop` |
| **From source** | `%LOCALAPPDATA%\MindSearch` | `~/Library/Application Support/MindSearch` |

### Web search

| Service | Key | Good for |
| --- | :---: | --- |
| **Open sources** | No | Wikipedia, MDN, Microsoft Learn, GitHub, Stack Overflow, Hacker News, arXiv, OpenAlex, Openverse and others. Not a search of the whole web |
| **Brave Search** | Yes | The whole web, news, images, products |
| **Tavily** | Yes | Research and news |
| **SearXNG** | No | All kinds, if you run your own |

### Keyboard

| Key | Does |
| --- | --- |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | Commands |
| <kbd>/</kbd> | Go to the search field |
| <kbd>↑</kbd> <kbd>↓</kbd> | Move through results |
| <kbd>Space</kbd> | Quick look |
| <kbd>Enter</kbd> | Open the file |
| <kbd>Ctrl</kbd> <kbd>F</kbd> | Find in the preview |
| <kbd>G</kbd>, then a letter | <kbd>S</kbd> search, <kbd>A</kbd> ask, <kbd>V</kbd> visual, <kbd>E</kbd> explore, <kbd>K</kbd> graph, <kbd>C</kbd> constellation, <kbd>T</kbd> timeline, <kbd>L</kbd> collections, <kbd>I</kbd> indexing, <kbd>H</kbd> activity |
| <kbd>Ctrl</kbd> <kbd>,</kbd> | Settings |
| <kbd>?</kbd> | All shortcuts |

On a Mac, use <kbd>⌘</kbd> in place of <kbd>Ctrl</kbd>.

<img src="assets/divider.svg" width="100%" alt=""/>

## 🔐 Privacy and security

**What leaves your computer, and when**

| You do this | This is sent |
| --- | --- |
| Search your files, look at the graph, ask with quotes | Nothing |
| Search the web | The search words and filters, to the search service |
| Download a model | A request for the model files, to Hugging Face |
| Ask with Ollama | Question and passages, to the address you set on your computer or private network |
| Ask with OpenAI or Mistral | That question, the chosen passages and the file names. You confirm each time |

- **Your files are only read.** Indexing never renames, moves, changes or deletes them. The app writes only its own data and what you export.
- **The engine answers only this computer.** Requests from other websites and unknown host names are refused.
- **Damaged files cannot stop the app.** Files are read in separate processes with limits on time, memory and size.
- **Citations are checked.** A written answer that cites nothing is replaced by quotes.
- **Keys go to the system's own store** when you enter them in the desktop app.

> [!CAUTION]
> The index is not encrypted. It holds the text of your files, and other programs that run under your account can read it. Switch on BitLocker or FileVault, and leave confidential drives out.

More in [docs/PRIVACY_AND_SECURITY.md](docs/PRIVACY_AND_SECURITY.md).

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧪 Development

Start the engine as in [step 3](#3-start-it), then run this in a second terminal:

```sh
cd frontend
npm run dev
```

Vite serves the interface at **http://localhost:5173** and passes requests on to the engine.

| Check | Where | Run |
| --- | --- | --- |
| Types | `frontend` | `npm run check` |
| Interface units | `frontend` | `npm test` |
| Whole app in a browser | `frontend` | `npx playwright install chromium`, then `npm run e2e`. Set `MINDSEARCH_PYTHON` to the full path of the Python in `.venv` |
| Engine | `backend` | `uv pip install --python ../.venv pytest reportlab`, then `python -m pytest -q` with the Python of `.venv` |

Tests that need the models are skipped while those are missing.

**Command line**, with `PYTHONPATH` set as in step 3 and the Python of `.venv`:

| Command | Does |
| --- | --- |
| `python -m mindsearch models` | Lists the models |
| `python -m mindsearch models --download` | Downloads the recommended ones, after asking |
| `python -m mindsearch reset` | Deletes the index, after asking. Your files stay |

### Project structure

```text
MindSearch/
├── assets/               pictures of this README
├── backend/
│   ├── mindsearch/       the engine
│   │   ├── api/          HTTP API and request checks
│   │   ├── extract/      readers for each file type
│   │   ├── migrations/   database steps
│   │   └── web/          web search, reader, saved pages
│   └── tests/
├── frontend/
│   ├── src/pages/        one file for each page
│   ├── src/graph/        3D and 2D graph
│   ├── src/components/   shared parts
│   ├── tests/            unit tests
│   └── e2e/              browser tests
├── desktop/
│   ├── src-tauri/        Rust shell and installer settings
│   └── splash/           start screen
├── benchmark/            search quality and speed measurements
├── docs/                 documentation and reports
├── sample-library/       example files to try it with
├── scripts/              build and measuring tools
└── .github/workflows/    Windows and macOS builds
```

<img src="assets/divider.svg" width="100%" alt=""/>

## 🩹 Troubleshooting

| What you see | What to do |
| --- | --- |
| `{"detail":"Not Found"}` in place of the app | Run `npm run build` in `frontend` and set `MINDSEARCH_STATIC_DIR` before you start the engine |
| Port 8083 is in use | Set `MINDSEARCH_PORT` to another number, such as `8090` |
| Only exact words are found | Download the models in **Settings → AI models** |
| A file is missing | Look for it in **Indexing**. The reason is next to it, and **Retry** reads it again |
| Scans are not found | Install Tesseract, then check that text recognition is on in **Settings → Indexing** |
| Results in other languages are poor | Choose `multilingual-e5-small` in **Settings → AI models** |
| "This address is not allowed" | Open `127.0.0.1` or `localhost`. Other names are refused on purpose |
| The build stops with `os error 32` | A virus scanner is holding the installer. Wait a moment, then run the build again with `--skip-bundle` |

<details>
<summary><b>Reinstall all packages (Windows)</b></summary>

<br/>

Your index and settings are kept, because they are in another folder. Close MindSearch, then run this in the main folder:

```powershell
Remove-Item -Recurse -Force .venv, frontend\node_modules, desktop\node_modules -ErrorAction SilentlyContinue
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r backend\requirements.lock
cd frontend; npm ci; npm run build; cd ..
.venv\Scripts\python.exe scripts\build_desktop.py
```

</details>

<img src="assets/divider.svg" width="100%" alt=""/>

## 📚 Documentation

| Topic | Read |
| --- | --- |
| **Using it** | [Installing](docs/INSTALL.md), [Troubleshooting](docs/TROUBLESHOOTING.md), [Sample library](docs/SAMPLE_LIBRARY.md) |
| **Trusting it** | [Privacy and security](docs/PRIVACY_AND_SECURITY.md), [What was verified on the desktop](docs/DESKTOP_VERIFICATION.md) |
| **How it works** | [Architecture](docs/ARCHITECTURE.md), [3D graph](docs/MINDSEARCH_3D_GRAPH.md), [Web search](docs/WEB_SEARCH_RELIABILITY.md), [Export](docs/MINDSEARCH_EXPORT_IMPLEMENTATION.md) |
| **Evidence** | [Functional tests](docs/MINDSEARCH_FUNCTIONAL_TEST_REPORT.md), [Indexing speed](docs/INDEXING_PERFORMANCE_FIX.md), [Release report](docs/MINDSEARCH_FINAL_RELEASE_REPORT.md) |
| **What changed** | [Changelog](docs/MINDSEARCH_CHANGELOG.md) |
| **Brand assets** | [Branding](branding/README.md) (`v1.2.1` geometric M-aperture identity, icons & NSIS artwork) |

Some documents have a part about an earlier version that ran in Docker. That way of running it is no longer in this repository.

## 📝 Good to know

- **PyMuPDF**, which reads the PDFs, is under the AGPL-3.0 or a commercial licence. That matters if you pass MindSearch on to others.
- **The sample library** is there for trying things out. A few of its files are damaged on purpose, to show how problems are reported.

<div align="center">

<img src="assets/divider.svg" width="100%" alt=""/>

<img src="assets/logo.svg" width="56" alt="MindSearch logo"/>

**MindSearch** · Find anything you have saved, by describing it

Made by **LoganthP**

<sub>If MindSearch found something you thought was lost, a ⭐ is much appreciated.</sub>

</div>
