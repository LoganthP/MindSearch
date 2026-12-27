from __future__ import annotations

import json
import zipfile
from io import BytesIO
from pathlib import Path

import openpyxl
import pymupdf
import pytest
from fastapi.testclient import TestClient

from mindsearch import exports as ex
from mindsearch.api.app import create_app


def test_all_export_formats_produce_valid_files(tmp_path: Path):
    rows = [
        {"file_id": 1, "name": "MongoDB Guide.pdf", "size": 1024, "status": "indexed", "note": "Café & naïve résumé"},
        {"file_id": 2, "name": "Notes with spaces.txt", "size": 256, "status": "failed", "note": "Timed out"},
    ]
    md = ex.rows_to_markdown("Test Report", rows)
    assert "# Test Report" in md and "MongoDB Guide.pdf" in md

    csv_bytes = ex.rows_to_csv(rows)
    assert b"MongoDB Guide.pdf" in csv_bytes and "Café".encode("utf-8") in csv_bytes

    jsonl_bytes = ex.rows_to_jsonl(rows)
    lines = jsonl_bytes.decode("utf-8").strip().splitlines()
    assert len(lines) == 2 and json.loads(lines[0])["file_id"] == 1

    xlsx_bytes = ex.rows_to_xlsx(rows, "Index Report")
    wb = openpyxl.load_workbook(BytesIO(xlsx_bytes))
    assert wb.active.title == "Index Report"
    assert wb.active.cell(2, 2).value == "MongoDB Guide.pdf"
    wb.close()

    pdf_bytes = ex.text_to_pdf("MindSearch Test PDF", "# Heading\n\nSome body text with Café.")
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    assert doc.page_count >= 1
    assert "MindSearch Test PDF" in doc[0].get_text()
    doc.close()

    docx_bytes = ex.text_to_docx("MindSearch Test DOCX", "# Heading\n\n- Bullet item\n\nParagraph text.")
    with zipfile.ZipFile(BytesIO(docx_bytes)) as zf:
        assert "word/document.xml" in zf.namelist()
        xml = zf.read("word/document.xml").decode("utf-8")
        assert "Bullet item" in xml

    # Atomic save to custom path with spaces and unicode
    custom = tmp_path / "Custom Folder" / "résumé report.pdf"
    res = ex.write_export_file(str(custom), pdf_bytes, overwrite=False)
    assert Path(res["path"]).exists()
    assert res["bytes"] == len(pdf_bytes)

    with pytest.raises(FileExistsError):
        ex.write_export_file(str(custom), pdf_bytes, overwrite=False)

    res2 = ex.write_export_file(str(custom), pdf_bytes, overwrite=True)
    assert res2["bytes"] == len(pdf_bytes)

    with pytest.raises(ValueError):
        ex.write_export_file("relative/path.pdf", pdf_bytes)


def test_export_api_save_and_download(make_core, tmp_path: Path):
    core = make_core(name="export-api")
    app = create_app(core.env, core)
    client = TestClient(app, headers={"Origin": "http://testserver", "X-MindSearch": "1"})
    rows = [{"file_id": 1, "name": "alpha.pdf", "status": "indexed"}]

    # Download fallback
    r = client.post("/api/export/download", json={
        "kind": "rows", "format": "xlsx", "filename": "my report",
        "params": {"title": "Report", "rows": rows},
    })
    assert r.status_code == 200
    assert "spreadsheetml" in r.headers["content-type"]
    assert r.headers["content-disposition"].endswith('my report.xlsx"')

    # Native save endpoint
    dest = tmp_path / "Outside Downloads" / "saved_results.csv"
    r2 = client.post("/api/export/save", json={
        "kind": "rows", "format": "csv", "path": str(dest), "overwrite": True,
        "params": {"title": "Report", "rows": rows},
    })
    assert r2.status_code == 200
    assert dest.exists()
    assert "alpha.pdf" in dest.read_text(encoding="utf-8")

    # Conversation export across formats
    cid = core.assistant.create(title="Export test", source="files")
    core.db.run(
        "INSERT INTO messages(conversation_id,role,text,engine,state,detail,created_at) VALUES (?,?,?,?,?,?,?)",
        (cid, "assistant", "Hello world answer", "quotes", "complete", "{}", 1.0),
    )
    for fmt in ("md", "txt", "json", "pdf", "docx"):
        rc = client.get(f"/api/conversations/{cid}/export?format={fmt}")
        assert rc.status_code == 200, f"format {fmt} failed"
        assert len(rc.content) > 10


def test_indexer_status_never_idle_with_pending_files(make_core, lib: Path):
    core = make_core(name="state-check")
    core.add_folder(str(lib))
    # Insert a pending file directly to simulate work queued while stage is idle
    fid = core.db.scalar("SELECT id FROM folders LIMIT 1")
    core.db.run(
        "INSERT INTO files(folder_id,path,rel_path,name,ext,category,size,mtime_ns,fs_modified,status,discovered_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (fid, str(lib / "a.txt"), "a.txt", "a.txt", ".txt", "document", 10, 1000000000, 1.0, "pending", 1.0),
    )
    st = core.indexer.status()
    assert st["waiting"] >= 1
    assert st["state"] == "working"
