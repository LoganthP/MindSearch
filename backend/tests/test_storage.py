
from mindsearch.config import Env
from mindsearch.core import Core
from mindsearch import storage


def test_volume_identity_and_consent(tmp_path, monkeypatch):
    root = tmp_path / "disk"
    root.mkdir()
    for name in ["AppData", "Windows", "System Volume Information", ".ssh", "Library", "Trash"]:
        (root / name).mkdir()
        (root / name / "private.txt").write_text("ignored")
    (root / "passwords.csv").write_text("ignored")
    original = root / "notes.txt"
    original.write_text("The brown fox")
    disk = lambda uid: (uid, str(root), "Travel", "Removable", 10000, 5000)
    inserted = ["A"]
    monkeypatch.setattr(storage, "identity", lambda m: (inserted[0], "Travel", "Removable"))
    env = Env(data_dir=tmp_path / "data")
    c = Core(env)
    try:
        c.storage.sync([disk("A")])
        assert not c.folders()
        c.db.set_state("auto_storage", True)
        c.storage.sync([disk("A")])
        first = c.folders()[0]["id"]
        c.indexer.scan_folder(first)
        assert [r[0] for r in c.db.all("SELECT name FROM files")] == ["notes.txt"]
        file_id = c.db.scalar("SELECT id FROM files")
        inserted[0] = "B"
        assert not c.storage.valid(first, root)
        c.storage.sync([disk("B")])
        assert not c.db.scalar("SELECT available FROM folders WHERE id=?", (first,))
        second = c.db.scalar("SELECT folder FROM volumes WHERE uid='B'")
        c.indexer.scan_folder(second)
        assert c.db.scalar("SELECT count(*) FROM files") == 2
        c.storage.sync([])
    finally:
        c.stop()
    c = Core(env)
    try:
        inserted[0] = "A"
        c.storage.sync([disk("A")])
        assert c.file_path(file_id)[1] == original
        c.remove_folder(first)
        c.storage.sync([disk("A")])
        assert not c.db.scalar("SELECT folder FROM volumes WHERE uid='A'")
        assert original.read_text() == "The brown fox"
    finally:
        c.stop()


def test_import_scope(tmp_path, monkeypatch):
    c = Core(Env(data_dir=tmp_path / "data"))
    try:
        import mindsearch.core
        monkeypatch.setattr(mindsearch.core, "forbidden", lambda n: False)
        path = tmp_path / "paper.txt"
        path.write_text("Test one file")
        (tmp_path / "sibling.txt").write_text("Not selected")
        fid = c.import_path(str(path))
        c.indexer.scan_folder(fid)
        assert [r[0] for r in c.db.all("SELECT name FROM files")] == ["paper.txt"]
    finally:
        c.stop()


def test_credential_boundary_and_removal(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from mindsearch.api import create_app
    from mindsearch import vault
    store = {}
    monkeypatch.setattr(vault, "get", lambda k: store.get(k, ""))
    monkeypatch.setattr(vault, "put", lambda k, v: store.update({k: v}))
    monkeypatch.setattr(vault, "prompt", lambda name: "test-only-token")
    app = create_app(Env(data_dir=tmp_path / "data", lifeline=True), start=False)
    with TestClient(app, headers={"X-MindSearch": "1"}) as c:
        assert c.put("/api/web/key", json={"provider": "brave", "key": "plaintext"}).status_code == 400
        assert c.put("/api/web/key", json={"provider": "brave", "prompt": True}).is_success
        assert store["brave"] == "test-only-token"
        assert "test-only-token" not in c.get("/api/web/status").text
        assert not app.state.core.db.get_state("key_brave")
        assert c.put("/api/web/key", json={"provider": "brave"}).is_success
        assert not store["brave"]


def test_index_tree_and_manual_swap(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from mindsearch.api import create_app
    disk = tmp_path / "disk"
    folder = disk / "papers"
    (folder / "finance").mkdir(parents=True)
    paper = folder / "finance" / "report.txt"
    paper.write_text("read this report")
    current = ["A"]
    monkeypatch.setattr(storage, "identity", lambda m: (current[0], "Disk", "Fixed"))
    app = create_app(Env(data_dir=tmp_path / "data"), start=False)
    c = app.state.core
    with TestClient(app) as client:
        c.storage.sync([("A", str(disk), "Disk", "Fixed", 700, 400)])
        fid = c.add_folder(str(folder), scan=False)
        c.indexer.scan_folder(fid)
        tree = f"/api/library/{fid}"
        assert client.get(tree).json()["entries"][0]["label"] == "finance/"
        assert client.get(tree, params={"prefix":"finance/"}).json()["entries"][0]["label"] == "report.txt"
        c.env.lifeline = True
        c.storage.bind(fid, folder)
        current[0] = "B"
        c.indexer.scan_folder(fid)
        assert not c.folders()[0]["available"]
        assert c.db.scalar("SELECT count(*) FROM files") == 1


def test_hosted_answer_sends_only_current_evidence(make_core, lib, monkeypatch):
    from conftest import settle
    from mindsearch.llm import Hosted

    c = make_core()
    (lib / "tides.txt").write_text("The tidal generator produces twelve megawatts of power.")
    (lib / "other.txt").write_text("Unrelated confidential maintenance record")
    c.add_folder(str(lib))
    settle(c)
    fid = c.db.scalar("SELECT id FROM files WHERE name='tides.txt'")
    cid = c.assistant.create(scope={"file_ids": [fid]})
    c.db.run("INSERT INTO messages(conversation_id,role,text,created_at) VALUES (?, 'user', ?, 1)",
             (cid, "Previous personal message"))
    sent = []

    def generate(self, messages, cancelled):
        sent.append((self.provider, str(messages)))
        yield "The tidal generator produces twelve megawatts of power [1]."

    monkeypatch.setattr(Hosted, "chat", generate)
    c.env.lifeline = True
    question = "How much power does the tidal generator produce?"
    local = list(c.assistant.ask(cid, question))
    assert not sent and local[-1]["type"] == "done"
    run = c.assistant.start(cid, question, hosted="mistral")
    answer = list(run.follow())[-1]["message"]
    assert answer["engine"] == "hosted:mistral" and "[1]" in answer["text"]
    assert len(sent) == 1 and sent[0][0] == "mistral"
    prompt = sent[0][1]
    assert question in prompt and "twelve megawatts" in prompt
    assert "Previous personal message" not in prompt and "confidential" not in prompt
    assert str(lib) not in prompt
