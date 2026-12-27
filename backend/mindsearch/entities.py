"""Entity, topic and concept extraction. All local; every item keeps the
passage it came from."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass

import numpy as np

from .textutil import STOPWORDS, sentences, stem

ANALYSIS_VERSION = 2

# name -> aliases. A leading "=" means "match this exact capitalisation only",
# for names that are also ordinary words.
TECHNOLOGIES: dict[str, list[str]] = {
    "React": ["=React", "react.js", "reactjs"], "Vue": ["vue.js", "vuejs", "=Vue"], "Angular": ["=Angular", "angularjs"], "Svelte": ["svelte"],
    "Next.js": ["next.js", "nextjs"], "Node.js": ["node.js", "nodejs"], "Express": ["express.js", "expressjs"], "Vite": ["=Vite"],
    "Tailwind CSS": ["tailwind"], "Three.js": ["three.js", "threejs"], "Electron": ["electron.js", "=Electron"], "Tauri": ["tauri"],
    "Django": ["django"], "Flask": ["=Flask"], "FastAPI": ["fastapi"], "Spring Boot": ["spring boot"], "GraphQL": ["graphql"], "REST": ["rest api", "restful"],
    "gRPC": ["grpc"], "WebSocket": ["websocket", "websockets"], "Docker": ["docker", "dockerfile", "docker compose", "docker-compose"], "Kubernetes": ["kubernetes", "k8s", "kubectl"],
    "Terraform": ["terraform"], "Ansible": ["ansible"], "Jenkins": ["jenkins"], "GitHub Actions": ["github actions"], "GitHub": ["github"], "GitLab": ["gitlab"], "Git": ["=Git", "git"],
    "Nginx": ["nginx"], "Apache Kafka": ["kafka"], "RabbitMQ": ["rabbitmq"], "Redis": ["redis"], "PostgreSQL": ["postgresql", "postgres"], "MySQL": ["mysql"],
    "SQLite": ["sqlite"], "MongoDB": ["mongodb"], "Elasticsearch": ["elasticsearch"], "Neo4j": ["neo4j"], "Firebase": ["firebase"], "Supabase": ["supabase"], "LanceDB": ["lancedb"],
    "AWS": ["=AWS", "amazon web services"], "Azure": ["=Azure"], "Google Cloud": ["google cloud", "=GCP"], "Linux": ["linux", "ubuntu", "debian"], "Raspberry Pi": ["raspberry pi"], "Arduino": ["arduino"],
    "TensorFlow": ["tensorflow"], "PyTorch": ["pytorch"], "Keras": ["keras"], "scikit-learn": ["scikit-learn", "sklearn"], "NumPy": ["numpy"], "pandas": ["pandas"], "OpenCV": ["opencv", "cv2"],
    "Hugging Face": ["hugging face", "huggingface"], "ONNX": ["onnx"], "LangChain": ["langchain"], "Ollama": ["ollama"], "CLIP": ["=CLIP"], "BERT": ["=BERT"], "MobileNet": ["mobilenet", "mobilenetv2"], "ResNet": ["resnet", "resnet50"],
    "YOLO": ["=YOLO", "yolov5", "yolov8"], "Jupyter": ["jupyter"], "Ethereum": ["ethereum"], "Hyperledger": ["hyperledger"], "Bitcoin": ["bitcoin"], "Solidity": ["solidity"],
    "OAuth": ["oauth", "oauth2"], "JWT": ["=JWT", "json web token"], "TLS": ["=TLS", "=SSL"], "WireGuard": ["wireguard"], "Wireshark": ["wireshark"], "Nmap": ["nmap"], "Metasploit": ["metasploit"],
    "Prometheus": ["=Prometheus"], "Grafana": ["grafana"], "Figma": ["figma"], "Excel": ["=Excel"], "Tableau": ["=Tableau"], "Power BI": ["power bi"], "Android": ["android"], "iOS": ["=iOS"], "Flutter": ["=Flutter"],
    "MQTT": ["mqtt"], "FreeRTOS": ["freertos"], "MATLAB": ["matlab"], "LaTeX": ["=LaTeX"], "Selenium": ["selenium webdriver", "=Selenium"], "Playwright": ["=Playwright"], "pytest": ["pytest"], "Jest": ["=Jest"],
}
LANGUAGES: dict[str, list[str]] = {
    "Python": ["python"], "JavaScript": ["javascript"], "TypeScript": ["typescript"], "Java": ["=Java"], "C++": ["=C++"], "C#": ["=C#"], "Go": ["golang"],
    "Rust": ["=Rust"], "Kotlin": ["kotlin"], "Swift": ["swiftui", "=Swift"], "PHP": ["=PHP"], "Ruby": ["=Ruby"], "SQL": ["=SQL"], "Scala": ["=Scala"], "Julia": ["julia language"], "Bash": ["=Bash"],
}

# Topic -> what it covers. The local text model measures how close a document is.
TOPICS: dict[str, str] = {
    "Machine learning": "machine learning models, training, features, classification and prediction",
    "Model evaluation": "measuring model quality with precision, recall, F1 score, confusion matrix and cross-validation",
    "Computer vision": "image classification, object detection and convolutional neural networks",
    "Natural language processing": "text processing, language models, tokenisation and embeddings",
    "Data analysis": "analysing datasets, statistics, charts and data cleaning",
    "Statistics": "probability, hypothesis testing, variance and confidence intervals",
    "Cybersecurity": "information security, attacks, vulnerabilities and defence",
    "Blockchain": "blockchain, distributed ledgers, smart contracts and consensus",
    "Cryptography": "encryption, hashing, keys and digital signatures",
    "Phishing and fraud": "phishing emails, scams and social engineering",
    "Computer networks": "network protocols, routing, firewalls and segmentation",
    "Databases": "databases, SQL, indexing, transactions and normalisation",
    "Operating systems": "operating systems, processes, scheduling and memory management",
    "Algorithms": "algorithms and data structures, sorting, searching and complexity",
    "Web development": "building web applications, frontend, backend and browsers",
    "Mobile development": "building mobile apps for phones",
    "DevOps": "deployment, containers, continuous integration and infrastructure",
    "Cloud computing": "cloud services, servers, scaling and storage",
    "Software testing": "software testing, unit tests, bugs and quality assurance",
    "Embedded systems": "embedded systems, sensors, microcontrollers and internet of things",
    "Signal processing": "signal processing, radar, filters and frequency analysis",
    "Agriculture": "farming, crops, plant disease and irrigation",
    "Renewable energy": "solar power, wind energy and electricity generation",
    "Climate and environment": "climate change, pollution and conservation",
    "Astronomy": "astronomy, planets, stars, telescopes and space missions",
    "Physics": "physics, mechanics, forces and energy",
    "Biology": "biology, cells, genetics and organisms",
    "Mathematics": "mathematics, algebra, calculus and proofs",
    "Economics": "economics, markets, inflation and trade",
    "Personal finance": "household budget, expenses, savings, rent and bills",
    "Business and strategy": "business plans, customers, revenue and strategy",
    "Marketing": "marketing, branding, campaigns and audiences",
    "Project management": "project plans, milestones, meetings, tasks and deadlines",
    "Career and internships": "internship, job application, resume and work experience",
    "Education": "teaching, courses, exams, lectures and study",
    "Travel": "travel itinerary, flights, hotels and sightseeing",
    "Food and cooking": "recipes, cooking, ingredients and meals",
    "Gardening": "gardening, plants, soil and watering",
    "Fitness": "exercise, running, training and workouts",
    "Housing": "rental agreement, lease, tenant, landlord and property",
    "Legal agreements": "contracts, legal terms, clauses and obligations",
    "History": "history, historical events and civilisations",
    "Literature": "novels, books, poetry and reading",
    "Music": "music, instruments, songs and concerts",
    "Photography": "photography, cameras, lenses and exposure",
    "Design": "graphic design, user interface, colour and typography",
}


@dataclass
class Entity:
    type: str
    key: str
    name: str
    mentions: int
    score: float | None
    score_kind: str | None
    chunk_id: int | None
    evidence: str


def _compile(table: dict[str, list[str]]) -> tuple[re.Pattern, re.Pattern, dict[str, str], dict[str, str]]:
    exact, loose = {}, {}
    for name, aliases in table.items():
        for a in aliases:
            (exact if a.startswith("=") else loose)[a.lstrip("=") if a.startswith("=") else a.lower()] = name
    def rx(keys, flags=0):
        alt = "|".join(re.escape(k).replace(r"\ ", r"[\s-]+") for k in sorted(keys, key=len, reverse=True))
        return re.compile(rf"(?<![\w.@/-])(?:{alt})(?![\w+#]|\.\w)", flags)
    return rx(exact), rx(loose, re.I), exact, loose


_GAZ = {"technology": _compile(TECHNOLOGIES), "language": _compile(LANGUAGES)}
KNOWN_TECH = {a.lstrip("=").lower() for t in (TECHNOLOGIES, LANGUAGES) for v in t.values() for a in v} | {n.lower() for t in (TECHNOLOGIES, LANGUAGES) for n in t}


def clip(text: str, start: int, end: int, size: int = 220) -> str:
    """The sentence around a match, shortened if needed."""
    s = max(text.rfind(". ", 0, start) + 2 if text.rfind(". ", 0, start) >= 0 else 0, text.rfind("\n", 0, start) + 1)
    stops = [i for i in (text.find(". ", end), text.find("\n", end)) if i >= 0]
    e = min(stops) + 1 if stops else len(text)
    if e - s > size:
        s, e = max(s, start - size // 2), min(e, end + size // 2)
    return re.sub(r"\s+", " ", text[s:e]).strip()


def gazetteer(chunks: list[dict]) -> list[Entity]:
    found: dict[tuple[str, str], Entity] = {}
    for kind, (exact_rx, loose_rx, exact, loose) in _GAZ.items():
        for c in chunks:
            spans = [(m, exact.get(re.sub(r"[\s-]+", " ", m[0])) or exact.get(m[0])) for m in exact_rx.finditer(c["text"])]
            spans += [(m, loose.get(m[0].lower()) or loose.get(re.sub(r"[\s-]+", " ", m[0].lower()))) for m in loose_rx.finditer(c["text"])]
            taken: set[int] = set()
            for m, name in spans:
                if not name or m.start() in taken:
                    continue
                taken.add(m.start())
                k = (kind, name.lower())
                if k in found:
                    found[k].mentions += 1
                else:
                    found[k] = Entity(kind, name.lower(), name, 1, None, None, c["id"], clip(c["text"], m.start(), m.end()))
    return list(found.values())


_TYPE = {"PER": "person", "ORG": "organization", "LOC": "location"}


def named_entities(tagger, chunks: list[dict], limit: int = 24) -> list[Entity]:
    use = [c for c in chunks if c["kind"] == "text"][:limit]
    if not tagger or not use:
        return []
    found: dict[tuple[str, str], Entity] = {}
    probs: dict[tuple[str, str], list[float]] = defaultdict(list)
    for c, ents in zip(use, tagger.tag([c["text"] for c in use])):
        for label, surface, p, a, b in ents:
            name = re.sub(r"['’]s$", "", re.sub(r"\s+", " ", surface)).strip(" .,;:-'\"")
            low = name.lower()
            if len(name) < 3 or not name[0].isupper() or low in KNOWN_TECH or low in STOPWORDS or (label != "PER" and name.isupper() and len(name) < 3):
                continue
            if "\n" in surface or re.search(r"[|{}<>=_/\\]|\d{3}", name):
                continue
            k = (_TYPE[label], low)
            probs[k].append(p)
            if k in found:
                found[k].mentions += 1
            else:
                found[k] = Entity(_TYPE[label], low, name, 1, None, "model probability", c["id"], clip(c["text"], a, b))
    # "Rao" in a document that also names "Meera Rao" is the same person.
    people = [k for k in found if k[0] == "person"]
    for k in sorted(people, key=lambda k: len(k[1])):
        full = [o for o in people if o != k and o in found and k[1] in o[1].split()]
        if " " not in k[1] and len(full) == 1:
            found[full[0]].mentions += found.pop(k).mentions
    for k, e in found.items():
        e.score = round(float(np.mean(probs[k])), 3)
    return list(found.values())


_VERBISH = frozenset(
    """use used uses using make made makes making get gets got see seen show shows shown give given take taken need needs needed want wants
    keep keeps kept help helps find found run runs running work works working add added adds set sets write written read reads start started end ends ended include
    includes including provide provides require requires required allow allows become becomes happen happens change changes changed move moved check checks checked
    new old good better best bad big small large great many much several various different important possible likely able first second third last next one two three four five
    six seven eight nine ten every another even still yet already always never often usually really quite around across without within along among per via etc eg ie
    thing things way ways lot lots bit kind sort type example examples case cases part parts number numbers time times day days week weeks month months year years today
    page section figure table note notes file files name names value values however therefore although though because since while whether either neither rather
    would could should might may must shall will can did does done went goes going come comes came said says say asked told tell left right put let look looks high low""".split()
)
_PHRASE_WORD = re.compile(r"[A-Za-z][A-Za-z0-9+#’'-]*")


def candidate_phrases(texts: list[str]) -> list[tuple[str, int]]:
    """Runs of content words (RAKE style), counted across the document."""
    counts: Counter[str] = Counter()
    surface: dict[str, Counter[str]] = defaultdict(Counter)
    for text in texts:
        for part in re.split(r"[.,;:!?()\[\]{}\"“”|\n\t/=<>*•–—]+", text):
            run: list[str] = []
            for w in [*_PHRASE_WORD.findall(part), "the"]:
                low = w.lower()
                if low in STOPWORDS or low in _VERBISH or len(w) < 3:
                    for n in (2, 3):
                        for i in range(len(run) - n + 1):
                            p = run[i : i + n]
                            key = " ".join(stem(x) for x in p)
                            counts[key] += 1
                            surface[key][" ".join(p)] += 1
                    for x in run:
                        if len(x) >= 5:
                            counts[stem(x)] += 1
                            surface[stem(x)][x] += 1
                    run = []
                else:
                    run.append(w)
    out = []
    for key, n in counts.items():
        words = key.count(" ") + 1
        if words == 1 and n < 3:
            continue
        name = surface[key].most_common(1)[0][0]
        out.append((name if any(c.isupper() for c in name[1:]) else name.lower(), n))
    out.sort(key=lambda t: (t[1] * (1 + 0.6 * t[0].count(" "))), reverse=True)
    return out


def concepts(embedder, chunks: list[dict], doc_vec: np.ndarray | None, top: int = 6) -> list[Entity]:
    """Key phrases, ranked by how close each is to the document as a whole."""
    texts = [c["text"] for c in chunks if c["kind"] in ("text", "ocr")][:40]
    cands = [(p, n) for p, n in candidate_phrases(texts) if p.lower() not in KNOWN_TECH][:36]
    if not cands:
        return []
    names = [p for p, _ in cands]
    freq = dict(cands)
    if embedder is not None and doc_vec is not None:
        vecs = embedder.passages(names, batch=32)
        sims = vecs @ doc_vec
        picked: list[int] = []
        # Maximal marginal relevance keeps the phrases from repeating each other.
        while len(picked) < min(top, len(names)):
            best, best_v = -1, -9.0
            for i in range(len(names)):
                if i in picked or any(set(names[i].lower().split()) <= set(names[j].lower().split()) for j in picked):
                    continue
                red = max((float(vecs[i] @ vecs[j]) for j in picked), default=0.0)
                v = 0.72 * float(sims[i]) - 0.28 * red + 0.01 * min(freq[names[i]], 5)
                if v > best_v:
                    best, best_v = i, v
            if best < 0:
                break
            picked.append(best)
        chosen = [(names[i], round(float(sims[i]), 3), "similarity to document") for i in picked]
    else:
        chosen = [(p, None, None) for p in names if freq[p] >= 2][:top]
    out = []
    for name, score, kind in chosen:
        rx = re.compile(r"[\s-]+".join(re.escape(stem(w)) + r"\w*" for w in name.lower().split()), re.I)
        for c in chunks:
            if m := rx.search(c["text"]):
                out.append(Entity("concept", " ".join(stem(w) for w in name.lower().split()), name, freq[name], score, kind, c["id"], clip(c["text"], m.start(), m.end())))
                break
    return out


class TopicMatcher:
    def __init__(self) -> None:
        self._cache: dict[str, np.ndarray] = {}

    def vectors(self, embedder) -> np.ndarray:
        mid = embedder.spec.id
        if mid not in self._cache:
            self._cache[mid] = embedder.passages([f"{k}: {v}" for k, v in TOPICS.items()])
        return self._cache[mid]

    def match(self, embedder, chunks: list[dict], chunk_vecs: np.ndarray, top: int = 2) -> list[Entity]:
        if embedder is None or len(chunk_vecs) == 0:
            return []
        t = self.vectors(embedder)
        doc = chunk_vecs.mean(0)
        doc = doc / max(float(np.linalg.norm(doc)), 1e-9)
        sims = t @ doc
        # Require closeness in absolute terms and compared with the other topics.
        z = (sims - sims.mean()) / max(float(sims.std()), 1e-6)
        out = []
        for i in np.argsort(-sims)[:top]:
            if sims[i] < embedder.spec.topic_similarity or z[i] < 3.0:
                continue
            best = int((chunk_vecs @ t[i]).argmax())
            name = list(TOPICS)[i]
            sents = sentences(chunks[best]["text"]) or [chunks[best]["text"]]
            out.append(Entity("topic", name.lower(), name, 1, round(float(sims[i]), 3), "cosine similarity", chunks[best]["id"], re.sub(r"\s+", " ", " ".join(sents[:2]))[:260]))
        return out
