"""Pure-Python local storage helpers for Yap Offline Dictation in LibreOffice Writer.

Reads Yap's local SQLite dictation history read-only and updates local custom-words.json
with atomic 0600 writes on POSIX. Makes zero network requests.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

MAX_WORD_LENGTH = 80
MAX_DECLINED = 2000
DELIVERED_STATUSES = ("inserted", "sent", "copied")


def clean_term(value: object) -> str:
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


def candidate_data_dirs(
    platform: Optional[str] = None,
    home: Optional[str] = None,
    appdata: Optional[str] = None,
    xdg_config: Optional[str] = None,
) -> List[Path]:
    plat = platform or sys.platform
    home_path = Path(home) if home else Path.home()
    if plat == "darwin":
        return [
            home_path / "Library" / "Application Support" / "Yap",
            home_path
            / "Library"
            / "Containers"
            / "cc.yapapp.mac"
            / "Data"
            / "Library"
            / "Application Support"
            / "Yap",
        ]
    if plat.startswith("win"):
        base = Path(appdata or os.environ.get("APPDATA") or (home_path / "AppData" / "Roaming"))
        return [base / "Yap"]
    base = Path(xdg_config or os.environ.get("XDG_CONFIG_HOME") or (home_path / ".config"))
    return [base / "Yap"]


def _dir_mtime(directory: Path) -> float:
    best = 0.0
    for rel in ("custom-words.json", os.path.join("dictation-history", "history.sqlite"), "."):
        target = directory / rel
        try:
            best = max(best, target.stat().st_mtime)
        except OSError:
            continue
    return best


def resolve_data_dir(
    platform: Optional[str] = None,
    home: Optional[str] = None,
    appdata: Optional[str] = None,
    xdg_config: Optional[str] = None,
) -> Optional[Path]:
    override = os.environ.get("YAP_DATA_DIR")
    if override:
        return Path(override)
    dirs = candidate_data_dirs(platform=platform, home=home, appdata=appdata, xdg_config=xdg_config)
    existing = [d for d in dirs if d.exists()]
    if existing:
        existing.sort(key=_dir_mtime, reverse=True)
        return existing[0]
    return dirs[0] if dirs else None


def read_latest_dictation(data_dir: Path) -> Optional[str]:
    db_path = data_dir / "dictation-history" / "history.sqlite"
    if not db_path.is_file():
        return None
    uri = f"file:{db_path.as_posix()}?mode=ro"
    conn = sqlite3.connect(uri, uri=True, timeout=2.0)
    try:
        row = conn.execute(
            "SELECT text FROM dictations WHERE status IN (?, ?, ?) ORDER BY created_at DESC LIMIT 1",
            DELIVERED_STATUSES,
        ).fetchone()
        if not row or not row[0]:
            return None
        return str(row[0]).replace("\r\n", "\n").strip()
    finally:
        conn.close()


def split_terms(raw_text: str) -> List[str]:
    out: List[str] = []
    seen = set()
    for piece in re.split(r"[\r\n,;]+", raw_text or ""):
        term = clean_term(piece)
        if not term or len(term) > MAX_WORD_LENGTH:
            continue
        key = term.lower()
        if key not in seen:
            seen.add(key)
            out.append(term)
    return out


def add_custom_words(data_dir: Path, terms: Iterable[str]) -> Tuple[List[str], List[str], int]:
    words_file = data_dir / "custom-words.json"
    words: List[dict] = []
    declined: List[dict] = []
    if words_file.is_file():
        try:
            raw = json.loads(words_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for item in raw.get("words", []):
                    if isinstance(item, dict) and isinstance(item.get("word"), str) and isinstance(item.get("heard"), list):
                        heard = [h for h in item["heard"] if isinstance(h, str)]
                        words.append({"word": item["word"], "heard": heard})
                for dec in raw.get("declined", []):
                    if isinstance(dec, dict) and isinstance(dec.get("word"), str) and isinstance(dec.get("heard"), str):
                        declined.append({"word": dec["word"], "heard": dec["heard"]})
                if len(declined) > MAX_DECLINED:
                    declined = declined[-MAX_DECLINED:]
        except (OSError, ValueError):
            pass

    existing = {item["word"].lower() for item in words}
    added: List[str] = []
    skipped: List[str] = []
    for raw_term in terms:
        term = clean_term(raw_term)
        if not term or len(term) > MAX_WORD_LENGTH:
            continue
        key = term.lower()
        if key in existing:
            skipped.append(term)
            continue
        existing.add(key)
        words.append({"word": term, "heard": []})
        added.append(term)

    if added:
        data_dir.mkdir(parents=True, exist_ok=True)
        tmp_file = words_file.with_suffix(".json.tmp")
        payload = json.dumps({"words": words, "declined": declined}, ensure_ascii=False) + "\n"
        tmp_file.write_text(payload, encoding="utf-8")
        if os.name == "posix":
            try:
                os.chmod(tmp_file, 0o600)
            except OSError:
                pass
        os.replace(tmp_file, words_file)

    return added, skipped, len(words)


def transcriber_url(locale_tag: str = "") -> str:
    tag = (locale_tag or "").lower()
    prefix = ""
    for code in ("de", "nl", "fr", "es", "it", "pt"):
        if tag.startswith(code):
            prefix = f"/{code}"
            break
    return f"https://yapapp.cc{prefix}/audio-to-text?utm_source=libreoffice&utm_medium=extension&utm_campaign=yap-libreoffice"
