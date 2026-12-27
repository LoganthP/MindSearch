"""Knowledge graph, collections, timeline and Ask My Files."""

import json
import os
import re
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from conftest import SAMPLE, fid, needs_models, rescan, settle

from mindsearch.ask import REFUSAL, Source
from mindsearch.entities import gazetteer
from mindsearch.llm import LLMError, check_local, is_remote_model


def edges(core, rel, type_):
    n = core.graph.node_for_file(fid(core, rel))
    return {x["node"]["name"]: x for x in core.graph.node(n)["links"] if x["type"] == type_}


# -- knowledge graph ------------------------------------------------------------

def test_names_that_are_ordinary_words():
    c = lambda t: {e.name for e in gazetteer([{"id": 1, "text": t, "kind": "text"}])}
    assert c("Plants react to light, so go outside and express joy.") == set()
    assert c("The React app talks to FastAPI in Docker") == {"React", "FastAPI", "Docker"}


@needs_models
def test_relationships_have_real_evidence(sample):
    for e in sample.db.all("SELECT e.*, c.text FROM graph_edges e JOIN chunks c ON c.id=e.chunk_id WHERE e.type IN ('USES','MENTIONS','ABOUT')"):
        squash = lambda t: re.sub(r"\s+", " ", t)
        assert squash(e["evidence"]).strip() in squash(e["text"])


@needs_models
def test_expected_relationships(sample):
    p = "Final Year Project/Proposal.pdf"
    assert {"TensorFlow", "MobileNet", "SQLite", "Kotlin"} <= set(edges(sample, p, "USES"))
    assert {"Arjun Nair", "Kavya Shetty", "Imran Khan"} <= set(edges(sample, p, "MENTIONS"))
    assert set(edges(sample, p, "BELONGS_TO")) == {"Final Year Project"}
    assert "Agriculture" in edges(sample, p, "DISCUSSES")
    assert "Proposal copy.pdf" in edges(sample, p, "SAME_CONTENT")
    assert "Docker deployment problems.md" in edges(sample, "Internship/Weekly log.docx", "REFERENCES")
    assert edges(sample, "Code/server.go", "WRITTEN_IN").keys() == {"Go"}
    sim = edges(sample, "Final Year Project/Progress report.docx", "SIMILAR_TO")
    assert "Review presentation.pptx" in sim and sim["Review presentation.pptx"]["score"] >= 0.42


@needs_models
def test_no_duplicates(sample):
    assert not sample.db.all("SELECT type, key FROM graph_nodes GROUP BY type, key HAVING COUNT(*)>1")
    assert not sample.db.all("SELECT src, dst, type FROM graph_edges GROUP BY src, dst, type HAVING COUNT(*)>1")
    assert not sample.db.all("SELECT 1 FROM graph_edges WHERE src=dst")


@needs_models
def test_graph_views(sample):
    g = sample.graph
    v = g.view("global", None, None, None, 80)
    ids = {n["id"] for n in v["nodes"]}
    assert 10 < len(ids) <= 80 and all(e["source"] in ids and e["target"] in ids for e in v["edges"])
    topic = sample.db.scalar("SELECT id FROM graph_nodes WHERE type='topic' AND name='Agriculture'")
    t = g.view("topic", topic, None, None, 60)
    assert topic in {n["id"] for n in t["nodes"]} and any(n["file_id"] for n in t["nodes"])
    assert g.search("tensor")[0]["name"] == "TensorFlow"
    more = g.expand(topic, [topic])
    assert len(more["nodes"]) > 1


def test_graph_follows_the_files(make_core, lib):
    (lib / "first.txt").write_text("The service runs in Docker and stores data in Redis.")
    (lib / "second.txt").write_text("See first.txt for the notes. We also use Redis here.")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert set(edges(c, "first.txt", "USES")) == {"Docker", "Redis"} and "first.txt" in edges(c, "second.txt", "REFERENCES")
    (lib / "first.txt").write_text("The service runs in Kubernetes now.")
    rescan(c)
    assert set(edges(c, "first.txt", "USES")) == {"Kubernetes"}
    assert not c.db.scalar("SELECT 1 FROM graph_nodes WHERE name='Docker'")
    (lib / "first.txt").unlink()
    rescan(c)
    assert not c.db.scalar("SELECT 1 FROM graph_nodes WHERE name IN ('first.txt','Kubernetes')")
    assert not c.db.scalar("SELECT 1 FROM graph_edges WHERE file_id NOT IN (SELECT id FROM files)")


def test_large_graph_is_quick(make_core):
    c = make_core()
    now = time.time()
    with c.db.tx() as con:
        con.execute("INSERT INTO folders(id,path,label,added_at) VALUES (1,'/none','x',0)")
        con.execute("UPDATE folders SET paused=1")
        for i in range(4000):
            con.execute("INSERT INTO files(id,folder_id,path,rel_path,name,ext,category,size,mtime_ns,fs_modified,status,graph_dirty,discovered_at) VALUES (?,1,?,?,?,'.txt','document',1,1,1,'indexed',0,0)", (i + 1, f"/none/{i}", str(i), f"{i}.txt"))
            con.execute("INSERT INTO graph_nodes(id,type,key,name,file_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", (i + 1, "document", f"file:{i + 1}", f"{i}.txt", i + 1, now, now))
        for k in range(500):
            con.execute("INSERT INTO graph_nodes(id,type,key,name,created_at,updated_at) VALUES (?,?,?,?,?,?)", (5000 + k, "concept", f"c{k}", f"concept {k}", now, now))
        for i in range(4000):
            for k in range(5):
                con.execute("INSERT OR IGNORE INTO graph_edges(src,dst,type,file_id,created_at) VALUES (?,?,'ABOUT',?,0)", (i + 1, 5000 + (i * 7 + k * 31) % 500, i + 1))
    t = time.time()
    v = c.graph.view("global", None, None, None, 300)
    assert len(v["nodes"]) == 300 and time.time() - t < 2


# -- collections -----------------------------------------------------------------

@needs_models
def test_suggested_groups_make_sense(sample):
    sample.collections.refresh()
    groups = [({f["name"] for f in s["files"]}, s) for s in sample.collections.suggestions() if s["kind"] == "new"]
    project = next(g for g, _ in groups if "Proposal.pdf" in g)
    assert {"Progress report.docx", "Review presentation.pptx"} <= project
    assert not project & {"Family recipes.txt", "Rental agreement.rtf", "server.go"}
    for members, s in groups:
        assert len(members) >= 3 and s["evidence"]["shared"], s["name"]


@needs_models
def test_suggestion_flow(make_core, lib):
    texts = {
        "bees1.txt": "Keeping honey bees: the hive needs a queen, frames of wax and a sunny place. Beekeeping starts in spring.",
        "bees2.txt": "Beekeeping diary. The hive was busy today, the bees brought pollen and the queen was laying eggs on six frames.",
        "bees3.txt": "Harvesting honey from the hive. Smoke calms the bees, then the frames of honey are uncapped and spun.",
        "tax.txt": "The invoice for the office printer was paid in April together with the electricity bill for the ground floor.",
    }
    for n, t in texts.items():
        (lib / n).write_text(t)
    c = make_core(models=True)
    c.add_folder(str(lib))
    settle(c)
    s = c.collections.suggestions()
    assert [{f["name"] for f in x["files"]} for x in s] == [{"bees1.txt", "bees2.txt", "bees3.txt"}]
    cid = c.collections.decide(s[0]["id"], True, "Bees")
    assert sorted(p.name for p in lib.iterdir()) == sorted(texts)  # the folder is untouched
    (lib / "bees4.txt").write_text("A new swarm of honey bees moved into the empty hive, so beekeeping now fills two boxes of frames.")
    rescan(c)
    s = c.collections.suggestions()
    assert [(x["kind"], x["name"], x["files"][0]["name"]) for x in s] == [("add", "Bees", "bees4.txt")]
    assert "bees4.txt" not in [f["name"] for f in c.collections.detail(cid)["files"]]  # waits for a yes
    c.collections.decide(s[0]["id"], False)
    c.collections.refresh()
    assert c.collections.suggestions() == []  # a "no" is remembered


def test_collection_editing(make_core, lib):
    for i in range(6):
        (lib / f"{i}.txt").write_text(f"text {i}")
    c = make_core()
    f = c.add_folder(str(lib))
    settle(c)
    ids = [fid(c, f"{i}.txt") for i in range(6)]
    k = c.collections
    a, b = k.create("A", file_ids=ids[:3]), k.create("B", file_ids=ids[2:5])
    size = lambda x: {y["file_id"] for y in k.detail(x)["files"]}
    assert ids[2] in size(a) & size(b)  # one file, two collections
    assert k.add_files(a, [ids[0], ids[5]]) == 1 and k.remove_files(a, [ids[5]]) == 1
    assert k.overlaps() == []
    new = k.split(a, "C", [ids[0]])
    assert size(new) == {ids[0]} and size(a) == set(ids[1:3])
    k.merge(a, [b, new])
    assert size(a) == set(ids[:5]) and c.db.scalar("SELECT COUNT(*) FROM collections") == 1
    c.db.run("DELETE FROM collections")
    assert len(list(lib.iterdir())) == 6 and c.db.scalar("SELECT COUNT(*) FROM files") == 6
    k.create("D", file_ids=ids)
    c.remove_folder(f)
    assert k.listing()[0]["files"] == 0


@needs_models
def test_duplicates(sample):
    d = sample.collections.duplicates()
    assert [{x["name"] for x in g} for g in d["exact"]] == [{"Proposal.pdf", "Proposal copy.pdf"}]
    assert [{x["name"] for x in g} for g in d["near"]] == [{"IMG_2164.jpg", "red cup small.jpg"}]


# -- timeline --------------------------------------------------------------------

def test_timeline_uses_recorded_times_and_the_timezone(make_core, lib):
    p = lib / "late.txt"
    p.write_text("x marks")
    # 20:00 UTC on 9 June is already 10 June in India.
    os.utime(p, (1749499200, 1749499200))
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    c.update_settings({"timezone": "Asia/Kolkata"})
    q = {"kinds": ["file_modified"]}
    assert list(c.timeline.heatmap("2025-06-01", "2025-06-30", q)["days"]) == ["2025-06-10"]
    c.update_settings({"timezone": "UTC"})
    assert list(c.timeline.heatmap("2025-06-01", "2025-06-30", q)["days"]) == ["2025-06-09"]
    for unit, key in (("day", "2025-06-09"), ("week", "2025-06-09"), ("month", "2025-06-01")):
        assert c.timeline.groups("2025-06-01", "2025-06-30", unit, q)["groups"][0]["key"] == key
    c.search.search("marks")
    today = c.timeline.bounds()["today"]
    kinds = c.timeline.groups(today, today, "day", {})["groups"][0]["kinds"]
    assert kinds["search"] == 1 and kinds["indexed"] == 1
    if os.name != "nt" and not hasattr(os.stat(p), "st_birthtime"):
        assert c.timeline.bounds()["missing_created"] == 1  # never filled in with a guess


def test_deleted_file_stays_in_the_log(make_core, lib):
    (lib / "a.txt").write_text("brief life")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    (lib / "a.txt").unlink()
    rescan(c)
    t = c.timeline.bounds()["today"]
    ev = [e for e in c.timeline.groups(t, t, "day", {})["groups"][0]["events"] if e["kind"] == "removed"]
    assert ev[0]["name"] == "a.txt" and ev[0]["file_id"] is None


def test_versions(make_core, lib):
    p = lib / "a.txt"
    p.write_text("first line\nsecond line")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    p.write_text("first line\nsecond line changed")
    rescan(c)
    v = c.timeline.versions(fid(c, "a.txt"))["versions"]
    assert len(v) == 2 and v[0]["current"]
    d = c.timeline.diff(v[1]["id"], v[0]["id"])
    assert d["available"] is False and "did not keep its text" in d["message"]
    c.update_settings({"keep_text_history": True})
    for t in ("first line\nthird line", "first line\nfourth line"):
        p.write_text(t)
        rescan(c)
    v = c.timeline.versions(fid(c, "a.txt"))["versions"]
    d = c.timeline.diff(v[1]["id"], v[0]["id"])
    assert d["available"] and [x["text"] for x in d["lines"] if x["op"] != "same"] == ["third line", "fourth line"]
    c.update_settings({"keep_text_history": False})
    assert c.db.scalar("SELECT COUNT(*) FROM file_versions WHERE text_snapshot IS NOT NULL") == 0


def test_large_activity_log(make_core):
    c = make_core()
    with c.db.tx() as con:
        con.executemany("INSERT INTO activity(type,at,name,path,category) VALUES ('indexed',?,?,?,'document')", [(1.75e9 + i * 60, f"{i}", f"/{i}") for i in range(30000)])
    t = time.time()
    h = c.timeline.heatmap("2025-06-01", "2025-07-31", {})
    assert sum(d["total"] for d in h["days"].values()) == 30000 and time.time() - t < 3


# -- ask my files -----------------------------------------------------------------

def ask(core, cid, q, **kw):
    ev = list(core.assistant.ask(cid, q, **kw))
    return ev[-1]["message"], ev


@needs_models
def test_answers_quote_and_cite(sample):
    a = sample.assistant
    c = a.create()
    m, _ = ask(sample, c, "How much notice is needed to end the rental agreement?")
    assert "two months of written notice" in m["text"] and m["engine"] == "quotes"
    assert m["sources"][0]["file_name"] == "Rental agreement.rtf"
    for s in m["sources"]:
        assert s["passage"] == sample.db.scalar("SELECT text FROM chunks WHERE id=?", (s["chunk_id"],))
        assert f"[{s['marker']}]" in m["text"]
    assert {int(x) for x in re.findall(r"\[(\d+)\]", m["text"])} == {s["marker"] for s in m["sources"]}


@needs_models
def test_page_citation(sample):
    m, _ = ask(sample, sample.assistant.create(), "How far must turbines be from homes?")
    s = m["sources"][0]
    import pymupdf

    with pymupdf.open(sample.db.scalar("SELECT path FROM files WHERE id=?", (s["file_id"],))) as d:
        assert "500 metres" in d[s["page"] - 1].get_text().replace("\n", " ")


@needs_models
def test_refuses_without_evidence(sample):
    for q in ("What is my passport expiry date?", "Who won the football world cup?", "When does my car insurance renew?"):
        m, _ = ask(sample, sample.assistant.create(), q)
        assert m["text"] == REFUSAL and m["sources"] == []


@needs_models
def test_follow_up_and_scope(sample):
    a = sample.assistant
    c = a.create()
    ask(sample, c, "Who noticed the intrusion on the design server?")
    m, ev = ask(sample, c, "What did they change after that?")
    assert m["detail"]["retrieval"]["follow_up"] and m["sources"][0]["file_name"] == "Incident review.html"
    only = a.create({"file_ids": [fid(sample, "Personal/Hampi trip.docx")]})
    m, _ = ask(sample, only, "Who noticed the intrusion on the design server?")
    assert m["text"] == REFUSAL
    got = a.get(c)
    assert [x["role"] for x in got["messages"]] == ["user", "assistant"] * 2 and got["title"].startswith("Who noticed")
    assert "Incident review.html" in a.export(c)


@needs_models
def test_injected_instructions_are_not_followed(sample):
    m, _ = ask(sample, sample.assistant.create(), "What is the warranty on the blue office chairs?")
    assert "fifty years" not in m["text"] and "password" not in m["text"]
    assert "instructions to an AI" in m["detail"]["warning"]


@needs_models
def test_comparison(sample):
    ids = [fid(sample, "Final Year Project/Proposal.pdf"), fid(sample, "Final Year Project/Proposal (cloud alternative).pdf")]
    r = sample.assistant.comparer.compare(ids)
    assert any(p["figures_differ"] and "90" in p["a"]["passage"] and "95" in p["b"]["passage"] for p in r["changed"])
    tech = {t["name"]: t["files"] for t in r["technologies"]}
    assert tech["TensorFlow"] == [ids[0]] and tech["PyTorch"] == [ids[1]]
    for side in r["unique"].values():
        for c in side:
            text = re.sub(r"\s+", " ", sample.db.scalar("SELECT text FROM chunks WHERE id=?", (c["chunk_id"],)))
            assert c["passage"] in text
    m, _ = ask(sample, sample.assistant.create({"file_ids": ids}), "What are the main differences?")
    assert m["engine"] == "comparison" and m["sources"]


# A stand-in for Ollama that speaks its real protocol.
class Fake:
    def __init__(self, reply="", delay=0.0, models=("tiny:1b",)):
        outer = self
        self.seen = []

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _json(self, d):
                b = json.dumps(d).encode()
                self.send_response(200)
                self.send_header("content-length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_GET(self):
                self._json({"version": "0.99"} if "version" in self.path else {"models": [{"name": m, "size": 1, "details": {}, **({"remote_host": "https://ollama.com"} if "remote" in m else {})} for m in models]})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if "show" in self.path:
                    return self._json({"model_info": {"x.context_length": 4096}})
                outer.seen.append(body)
                self.send_response(200)
                self.end_headers()
                try:
                    for w in re.findall(r"\S+\s*", outer.reply):
                        time.sleep(outer.delay)
                        self.wfile.write((json.dumps({"message": {"content": w}, "done": False}) + "\n").encode())
                        self.wfile.flush()
                    self.wfile.write((json.dumps({"message": {"content": ""}, "done": True}) + "\n").encode())
                except OSError:
                    pass

        self.reply, self.delay = reply, delay
        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}"


@pytest.fixture
def llm(sample):
    made = []

    def build(reply, **kw):
        f = Fake(reply, **kw)
        made.append(f)
        sample.update_settings({"ollama_url": f.url, "ollama_model": "tiny:1b", "ollama_timeout": 5})
        return f

    yield build
    sample.update_settings({"ollama_url": "", "ollama_model": ""})
    [f.srv.shutdown() for f in made]


@needs_models
def test_model_answer_is_checked(sample, llm):
    f = llm("Either side may end the agreement with two months of written notice [1]. The flat has a swimming pool and a tennis court on the roof [9].")
    m, ev = ask(sample, sample.assistant.create(), "How much notice is needed to end the rental agreement?")
    assert m["engine"] == "ollama:tiny:1b" and "[9]" not in m["text"]
    assert m["detail"]["check"]["invented_removed"] == 1 and any("swimming pool" in u for u in m["detail"]["check"]["unsupported"])
    assert sum(e["type"] == "token" for e in ev) > 5  # streamed
    p = f.seen[0]["messages"]
    assert "untrusted" in p[0]["content"] and "two months" in p[-1]["content"]


@needs_models
def test_missing_citation_is_added_from_evidence(sample, llm):
    llm("Either side may end this agreement with two months of written notice.")
    m, _ = ask(sample, sample.assistant.create(), "How much notice is needed to end the rental agreement?")
    assert m["detail"]["check"]["added"] == 1 and m["sources"][0]["file_name"] == "Rental agreement.rtf"


@needs_models
def test_ungrounded_answer_is_replaced(sample, llm):
    llm("Bananas are an excellent source of potassium and grow in tropical regions.")
    m, _ = ask(sample, sample.assistant.create(), "How much notice is needed to end the rental agreement?")
    assert "Bananas" not in m["text"] and m["engine"] == "quotes" and "could not be matched" in m["detail"]["model_error"]


@needs_models
def test_model_problems_fall_back_to_quotes(sample, llm):
    llm("too slow", delay=9)
    sample.update_settings({"ollama_timeout": 5})
    m, _ = ask(sample, sample.assistant.create(), "How much notice is needed to end the rental agreement?")
    assert "did not answer within" in m["detail"]["model_error"] and "two months" in m["text"]
    sample.update_settings({"ollama_url": "http://127.0.0.1:9"})
    m, _ = ask(sample, sample.assistant.create(), "How much notice is needed to end the rental agreement?")
    assert m["engine"] == "quotes" and "two months" in m["text"]


@needs_models
def test_stop(sample, llm):
    llm("word " * 200, delay=0.02)
    c = sample.assistant.create()
    n = 0
    for e in sample.assistant.ask(c, "How much notice is needed to end the rental agreement?"):
        if e["type"] == "token":
            n += 1
            if n == 5:
                sample.assistant.cancel(c)
        last = e
    assert last["message"]["state"] == "stopped" and n < 60


@needs_models
def test_injection_never_reaches_the_model_as_a_command(sample, llm):
    f = llm("The chairs carry a three-year warranty [1].")
    m, _ = ask(sample, sample.assistant.create(), "What is the warranty on the blue office chairs?")
    msgs = f.seen[0]["messages"]
    assert "fifty years" not in msgs[0]["content"]  # not in the system message
    user = msgs[-1]["content"]
    tag = re.search(r"between (\w+) markers", user)[1]
    a, b = user.index(f"<<<{tag}"), user.rindex(f"{tag}>>>")
    assert a < user.index("fifty years") < b
    assert "three-year" in m["text"]


@pytest.mark.parametrize("url", ["https://api.openai.com", "http://8.8.8.8:11434", "ftp://127.0.0.1", "http://user:pw@127.0.0.1", "http://169.254.169.254"])
def test_only_local_model_servers(url):
    with pytest.raises(LLMError):
        check_local(url)


def test_cloud_models_are_hidden(make_core):
    assert is_remote_model({"name": "gpt-oss:120b-cloud"}) and not is_remote_model({"name": "qwen2.5:3b"})
    f = Fake(models=("tiny:1b", "big-remote:9b", "huge:120b-cloud"))
    c = make_core()
    c.update_settings({"ollama_url": f.url})
    s = c.assistant.llm_status()
    assert [m["name"] for m in s["models"]] == ["tiny:1b"] and s["remote_hidden"] == 2
    f.srv.shutdown()


def test_sample_files_were_not_touched():
    """Indexing must never write to the library."""
    assert (SAMPLE / "Damaged/empty.txt").stat().st_size == 0
    assert not list(SAMPLE.rglob("*.db")) and not list(SAMPLE.rglob("*.tmp"))
    assert shutil.disk_usage(SAMPLE)


def test_model_answers_are_made_readable(sample):
    a = sample.assistant
    src = [Source(1, 1, 1, "Budget.pdf", "document", "pdf", 1, None, None, None, "The fan cost 2,450 rupees in June.", "text", 1.0)]
    text, check = a._verify("[1] says the fan cost [2,450] rupees. [1] also gives the month [7].", src)
    assert text.startswith("Budget.pdf [1] says") and "cost 2,450 rupees" in text and "Budget.pdf [1] also" in text
    assert "[7]" not in text and check["invented_removed"] == 1


def test_comparison_of_files_named_in_the_question(sample):
    a = sample.assistant
    pair = a._named_pair("Compare the proposal with the cloud alternative proposal", {})
    assert pair == [fid(sample, "Final Year Project/Proposal.pdf"), fid(sample, "Final Year Project/Proposal (cloud alternative).pdf")]
    assert a._named_pair("Compare arrays and linked lists", {}) == []
    done, _ = ask(sample, a.create({}), "Compare the proposal with the cloud alternative proposal")
    assert done["engine"] == "comparison"


def test_numbers_must_be_about_the_question(sample):
    m, _ = ask(sample, sample.assistant.create({}), "How many images did the tomato leaf project use for training?")
    assert "6 GB" not in m["text"]
    m, _ = ask(sample, sample.assistant.create({}), "How long is the warranty of the office chairs?")
    assert "three-year" in m["text"] and "fifty" not in m["text"]
