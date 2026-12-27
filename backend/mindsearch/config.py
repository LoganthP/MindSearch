"""Process configuration (environment) and user settings (stored in SQLite)."""

from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_home() -> Path:
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "MindSearch"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "MindSearch"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "mindsearch"


class Env(BaseSettings):
    """Settings that are fixed for the life of the process."""

    model_config = SettingsConfigDict(env_prefix="MINDSEARCH_", extra="ignore")

    mode: Literal["native", "docker"] = "native"
    host: str = "127.0.0.1"
    port: int = 8083
    data_dir: Path = Field(default_factory=_default_home)
    models_dir: Path | None = None
    static_dir: Path | None = None
    # In Docker only folders below these roots can be indexed.
    library_roots: str = "/data/library"
    # Host names the browser may use to reach the API (DNS-rebinding protection).
    allowed_hosts: str = "localhost,127.0.0.1,[::1],testserver"
    allowed_origins: str = ""
    ollama_url: str = "http://127.0.0.1:11434"
    # Web search. Empty means not set up. Keys may also be typed into Settings.
    searxng_url: str = ""
    brave_api_key: str = ""
    tavily_api_key: str = ""
    github_token: str = ""
    auto_add_library: bool = False
    log_level: str = "INFO"
    log_json: bool = False
    # Set by the desktop shell, which holds the other end of our stdin: when it
    # closes, for any reason, the server finishes its work and exits.
    lifeline: bool = False

    @property
    def models_path(self) -> Path:
        return self.models_dir or self.data_dir / "models"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "mindsearch.db"

    @property
    def vectors_path(self) -> Path:
        return self.data_dir / "vectors"

    @property
    def thumbs_path(self) -> Path:
        return self.data_dir / "thumbnails"

    @property
    def uploads_path(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def backups_path(self) -> Path:
        return self.data_dir / "backups"

    @property
    def pages_path(self) -> Path:
        """Web pages the user chose to keep, as ordinary text files."""
        return self.data_dir / "saved-pages"

    @property
    def roots(self) -> list[Path]:
        return [Path(p.strip()) for p in self.library_roots.split(os.pathsep if os.pathsep in self.library_roots else ",") if p.strip()]

    def ensure_dirs(self) -> None:
        for p in (self.data_dir, self.models_path, self.vectors_path, self.thumbs_path, self.uploads_path):
            p.mkdir(parents=True, exist_ok=True)


@lru_cache
def env() -> Env:
    return Env()


DEFAULT_EXCLUDED_DIRS = [
    "node_modules", ".git", ".hg", ".svn", "__pycache__", ".venv", "venv", "env", ".tox", ".mypy_cache",
    ".pytest_cache", "dist", "build", "target", ".next", ".cache", "$RECYCLE.BIN", "System Volume Information",
    "AppData", ".idea", ".vscode",
]


class UserSettings(BaseModel):
    """Everything the user can change on the Settings page."""

    # Indexing
    workers: int = Field(default_factory=lambda: max(2, min(4, (os.cpu_count() or 2) // 4)), ge=1, le=8, description="Files extracted in parallel")
    inference_threads: int = Field(default_factory=lambda: max(2, min(8, (os.cpu_count() or 2) // 2)), ge=1, le=16, description="CPU threads used by the models")
    max_file_mb: int = Field(100, ge=1, le=2048)
    max_image_megapixels: int = Field(80, ge=1, le=400)
    index_hidden: bool = False
    follow_symlinks: bool = False
    excluded_dirs: list[str] = Field(default_factory=lambda: list(DEFAULT_EXCLUDED_DIRS))
    excluded_extensions: list[str] = Field(default_factory=list)
    ocr_enabled: bool = True
    ocr_languages: str = Field("eng", pattern=r"^[a-zA-Z_]{3,12}(\+[a-zA-Z_]{3,12})*$")
    ocr_max_pages: int = Field(40, ge=0, le=1000)
    index_archives: bool = True
    archive_max_mb: int = Field(200, ge=1, le=4096)
    archive_max_entries: int = Field(2000, ge=1, le=50000)
    archive_entry_seconds: int = Field(60, ge=10, le=600)
    archive_max_depth: int = Field(2, ge=0, le=4)
    watch_enabled: bool = True
    rescan_seconds: int = Field(120, ge=15, le=86400)
    # Models
    text_model: str = "all-minilm-l6-v2"
    image_model: str = "clip-vit-b32"
    rerank_enabled: bool = True
    # Search
    timezone: str = "UTC"
    results_limit: int = Field(200, ge=20, le=1000)
    # Privacy
    save_search_history: bool = True
    record_activity: bool = True
    keep_text_history: bool = False
    upload_retention_minutes: int = Field(60, ge=1, le=10080)
    # Assistant
    ollama_url: str = ""
    ollama_model: str = ""
    ollama_timeout: int = Field(120, ge=5, le=900)
    # Web search. Only the words of a search and opened addresses leave this computer.
    web_enabled: bool = True
    web_provider: Literal["auto", "searxng", "brave", "tavily", "open"] = "auto"
    web_priority: list[Literal["searxng", "brave", "tavily", "open"]] = Field(default_factory=list, max_length=4)
    web_disabled: list[Literal["searxng", "brave", "tavily", "open"]] = Field(default_factory=list, max_length=4)
    web_searxng_url: str = Field("", max_length=300)
    web_safe: int = Field(1, ge=0, le=2)
    web_language: str = Field("", pattern=r"^([a-z]{2,3})?$")
    web_region: str = Field("", pattern=r"^([A-Z]{2})?$")
    web_rerank: bool = True
    web_icons: bool = True
    web_suggest: bool = False
    search_scope: Literal["local", "web", "both"] = "local"
    # Small previews of files that seem to hold card numbers, passwords and the like
    mask_previews: bool = True
    backups_keep: int = Field(3, ge=0, le=14)
    # Graph
    graph_similarity: float = Field(0.0, ge=0.0, le=1.0, description="0 uses the model's calibrated default")
    # Appearance
    theme: Literal["system", "light", "dark"] = "system"
    density: Literal["compact", "comfortable"] = "compact"
    motion: Literal["system", "reduced"] = "system"
    graph_mode: Literal["3d", "2d"] = "3d"

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str) -> str:
        from zoneinfo import ZoneInfo

        try:
            ZoneInfo(v)
        except Exception as exc:
            raise ValueError(f"Unknown time zone: {v}") from exc
        return v

    @field_validator("web_searxng_url")
    @classmethod
    def _searx(cls, v: str) -> str:
        from urllib.parse import urlsplit

        v = v.strip().rstrip("/")
        u = urlsplit(v)
        if v and (u.scheme not in ("http", "https") or not u.hostname or u.username or u.query or u.fragment):
            raise ValueError("Enter an address such as http://127.0.0.1:8888")
        return v

    @field_validator("excluded_extensions")
    @classmethod
    def _exts(cls, v: list[str]) -> list[str]:
        return sorted({("." + e.strip().lstrip(".").lower()) for e in v if e.strip().strip(".")})

    @field_validator("excluded_dirs")
    @classmethod
    def _dirs(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(d.strip().rstrip("/\\") for d in v if d.strip()))


def merge_settings(current: UserSettings, patch: dict[str, Any]) -> UserSettings:
    unknown = set(patch) - set(UserSettings.model_fields)
    if unknown:
        raise ValueError(f"Unknown setting: {', '.join(sorted(unknown))}")
    return UserSettings.model_validate({**current.model_dump(), **patch})
