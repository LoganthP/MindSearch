from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from mindsearch.query import parse

NOW = datetime(2026, 12, 26, 6, 30, tzinfo=timezone.utc)  # Saturday noon in India
TZ = "Asia/Kolkata"


def day(ts):
    return datetime.fromtimestamp(ts, ZoneInfo(TZ)).strftime("%Y-%m-%d") if ts else None


@pytest.mark.parametrize("q, field, start, end", [
    ("Find documents modified last week", "modified", "2026-12-14", "2026-12-21"),
    ("Show screenshots from December", "modified", "2026-12-01", "2027-01-01"),
    ("Find files I indexed yesterday", "indexed", "2026-12-25", "2026-12-26"),
    ("Show my project documents from the last three months", "modified", "2026-09-26", None),
    ("presentation I edited last month", "modified", "2026-11-01", "2026-12-01"),
    ("photos taken in 2024", "created", "2024-01-01", "2025-01-01"),
    ("notes from March 2025", "modified", "2025-03-01", "2025-04-01"),
    ("reports since October", "modified", "2026-10-01", None),
    ("files from the last 7 days", "modified", "2026-12-20", None),
    ("code before 2023", "modified", None, "2023-01-01"),
    ("notes from last friday", "modified", "2026-12-25", "2026-12-26"),
])
def test_dates(q, field, start, end):
    d = parse(q, TZ, NOW).date
    assert (d.field, day(d.start), day(d.end)) == (field, start, end)


def test_day_boundaries_follow_the_timezone():
    assert parse("today", "Asia/Kolkata", NOW).date.start != parse("today", "UTC", NOW).date.start


def test_month_ahead_of_now_means_last_year():
    p = parse("notes from November", TZ, datetime(2026, 3, 1, tzinfo=timezone.utc))
    assert day(p.date.start) == "2025-11-01"


@pytest.mark.parametrize("q", ["you may want this", "marching band practice", "the second world war", "august company values"])
def test_ordinary_words_are_not_dates(q):
    assert parse(q, TZ, NOW).date is None


@pytest.mark.parametrize("q, text", [
    ("Find the PDF containing my final-year project proposal.", "final-year project proposal"), ("Find the document where I discussed blockchain security.", "blockchain security"), ("apartment lease and deposit", "apartment lease and deposit"),
    ("astronomy club", "astronomy club"), ("getting customers for a new business", "getting customers for a new business"), ("Find the Python code I wrote for binary search", "binary search"),
])
def test_request_words_are_removed(q, text):
    assert parse(q, TZ, NOW).text == text


def test_types():
    assert parse("Find the PDF about tomatoes").extensions == [".pdf"]
    assert parse("python code for sorting").extensions == [".py"] and parse("python code for sorting").categories == ["code"]
    assert parse("images of a red car").categories == ["image"]
    assert parse("notes about image classification").categories == []
    assert parse("notes about presentation design").categories == []
    assert parse("spreadsheet with number of leaf photographs").categories == ["spreadsheet"]
    assert parse("report on the quality of our photographs").categories == []


def test_phrases_and_removed_chips():
    p = parse('"guard cells" from last week', TZ, NOW)
    assert p.phrases == ["guard cells"] and p.date
    q = parse('"guard cells" from last week', TZ, NOW, ignore=("date",))
    assert q.date is None


def test_backgrounds():
    p = parse("screenshots of dashboards with blue and purple backgrounds")
    assert p.background == ["blue", "purple"] and p.wants_image and "blue and purple" in p.scene
