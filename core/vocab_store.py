import csv
from datetime import datetime
import io
import json
from pathlib import Path
import re
from typing import Any, Dict, List
import unicodedata
import uuid

from core.parser import chinese_to_pinyin, contains_cjk


def pinyin_to_plain(py_str: str) -> str:
    """Chuyển Pinyin có dấu sang không dấu (ü -> v) phục vụ tìm kiếm & gõ kiểm tra."""
    if not py_str:
        return ""
    s = py_str.strip().strip("/").lower()
    for ch in ("ǖ", "ǘ", "ǚ", "ǜ", "ü"):
        s = s.replace(ch, "v")
    norm = unicodedata.normalize("NFD", s)
    no_marks = "".join(c for c in norm if unicodedata.category(c) != "Mn")
    no_marks = re.sub(r"[1-5]", "", no_marks)
    no_marks = re.sub(r"[^a-z0-9\s]", " ", no_marks)
    return re.sub(r"\s+", " ", no_marks).strip()


def slugify_id(text: str) -> str:
    s = unicodedata.normalize("NFD", (text or "").strip().lower())
    s = s.replace("đ", "d")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or f"set-{uuid.uuid4().hex[:8]}"


class VocabStore:
    def __init__(self, projects_dir: Path) -> None:
        self.projects_dir = projects_dir
        self.sets_file = projects_dir / "vocab_custom_sets.json"
        self.progress_file = projects_dir / "vocab_progress.json"

    def load_custom_sets(self) -> List[Dict[str, Any]]:
        if not self.sets_file.exists():
            return []
        try:
            data = json.loads(self.sets_file.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def save_custom_sets(self, sets: List[Dict[str, Any]]) -> None:
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.sets_file.write_text(json.dumps(sets, ensure_ascii=False, indent=2), encoding="utf-8")

    def normalize_card(self, raw: Dict[str, Any], set_id: str, set_title: str, num: int) -> Dict[str, Any]:
        hanzi = str(raw.get("hanzi", "")).strip()
        meaning = str(raw.get("meaning", "")).strip()
        py = str(raw.get("pinyin", "")).strip()
        if not py and hanzi:
            py = chinese_to_pinyin(hanzi)
        py_plain = str(raw.get("pinyinPlain", "")).strip() or pinyin_to_plain(py)
        card_id = str(raw.get("id", "")).strip() or f"{set_id}-{num}"
        return {
            "id": card_id,
            "num": num,
            "setId": set_id,
            "setTitle": set_title,
            "hanzi": hanzi,
            "pinyin": py,
            "pinyinPlain": py_plain,
            "hanViet": str(raw.get("hanViet", "")).strip(),
            "pos": str(raw.get("pos", "")).strip() or "Từ vựng",
            "meaning": meaning,
            "note": str(raw.get("note", "")).strip(),
            "example": str(raw.get("example", "")).strip(),
        }

    def upsert_custom_set(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        title = str(payload.get("title", "")).strip()
        if not title:
            raise ValueError("Tên bộ từ vựng không được để trống.")

        sets = self.load_custom_sets()
        raw_id = str(payload.get("id", "")).strip()
        if raw_id and raw_id.startswith("custom-"):
            set_id = raw_id
        elif raw_id:
            set_id = f"custom-{slugify_id(raw_id)}"
        else:
            base_slug = f"custom-{slugify_id(title)}"
            existing_ids = {s.get("id") for s in sets}
            set_id = base_slug if base_slug not in existing_ids else f"{base_slug}-{uuid.uuid4().hex[:4]}"

        raw_cards = payload.get("cards") or []
        cards: List[Dict[str, Any]] = []
        for item in raw_cards:
            hz = str(item.get("hanzi", "")).strip()
            mn = str(item.get("meaning", "")).strip()
            if not hz and not mn:
                continue
            cards.append(self.normalize_card(item, set_id, title, len(cards) + 1))

        if not cards and not str(payload.get("grammar", "")).strip():
            raise ValueError("Bộ từ vựng cần có ít nhất 1 thẻ từ hoặc nội dung ghi chú ngữ pháp.")

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        new_doc = {
            "id": set_id,
            "title": title,
            "category": "custom",
            "summary": str(payload.get("summary", "")).strip() or f"Bộ thẻ tự tạo ({len(cards)} thuật ngữ)",
            "cardCount": len(cards),
            "cards": cards,
            "grammar": str(payload.get("grammar", "")).strip(),
            "updatedAt": now_str,
        }

        replaced = False
        for i, existing in enumerate(sets):
            if existing.get("id") == set_id:
                sets[i] = new_doc
                replaced = True
                break
        if not replaced:
            sets.insert(0, new_doc)

        self.save_custom_sets(sets)
        return new_doc

    def delete_custom_set(self, set_id: str) -> List[Dict[str, Any]]:
        sets = [s for s in self.load_custom_sets() if s.get("id") != set_id]
        self.save_custom_sets(sets)
        return sets

    def load_progress(self) -> Dict[str, Any]:
        if not self.progress_file.exists():
            return {}
        try:
            data = json.loads(self.progress_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def save_progress(self, payload: Dict[str, Any]) -> None:
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.progress_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def parse_vocab_import_text(raw_text: str) -> List[Dict[str, str]]:
    """
    Nhập danh sách từ vựng thông minh từ nhiều định dạng:
    1. CSV / TSV (chuẩn Anki / Vision: Hanzi,Pinyin,Nghia,GhiChu,ViDu,Tags hoặc Hanzi\tNghia)
    2. Từng dòng ngăn bởi '|' hoặc ' - ' hoặc ' : ' (VD: 故障 | sự cố, hỏng hóc)
    3. Cặp 2 dòng xen kẽ Việt - Trung (hoặc Trung - Việt, tự nhận diện dòng có chữ Hán)
    """
    text = (raw_text or "").strip()
    if not text:
        return []

    non_empty_lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not non_empty_lines:
        return []

    first_line = non_empty_lines[0]

    # Trường hợp 1: CSV / TSV có dấu tab hoặc dấu phẩy kèm tiêu đề hoặc nhiều cột
    is_tsv = "\t" in first_line
    first_lower = first_line.lower()
    has_csv_header = ("," in first_line or "\t" in first_line) and (
        "hanzi" in first_lower or "pinyin" in first_lower or "nghia" in first_lower
    )

    if is_tsv or has_csv_header:
        delimiter = "\t" if is_tsv else ","
        reader = csv.reader(io.StringIO(text), delimiter=delimiter)
        rows = [[cell.strip() for cell in r] for r in reader if any(cell.strip() for cell in r)]
        if not rows:
            return []

        start_idx = 1 if has_csv_header else 0
        cards: List[Dict[str, str]] = []
        for r in rows[start_idx:]:
            if len(r) == 1:
                continue
            if len(r) == 2:
                a, b = r[0], r[1]
                if contains_cjk(b) and not contains_cjk(a):
                    hanzi, meaning = b, a
                else:
                    hanzi, meaning = a, b
                py = chinese_to_pinyin(hanzi)
                cards.append(
                    {
                        "hanzi": hanzi,
                        "pinyin": py,
                        "pinyinPlain": pinyin_to_plain(py),
                        "hanViet": "",
                        "pos": "Từ vựng",
                        "meaning": meaning,
                        "note": "",
                        "example": "",
                    }
                )
            else:
                hanzi = r[0]
                py = r[1] or chinese_to_pinyin(hanzi)
                meaning = r[2]
                note = r[3] if len(r) > 3 else ""
                example = r[4] if len(r) > 4 else ""
                han_viet = ""
                if note and len(note.split()) <= 4 and not contains_cjk(note):
                    han_viet = note.replace("Hán Việt:", "").strip()
                cards.append(
                    {
                        "hanzi": hanzi,
                        "pinyin": py,
                        "pinyinPlain": pinyin_to_plain(py),
                        "hanViet": han_viet,
                        "pos": "Từ vựng",
                        "meaning": meaning,
                        "note": note if not han_viet else "",
                        "example": example,
                    }
                )
        if cards:
            return cards

    # Trường hợp 2: Mỗi dòng có ký tự ngăn cách '|', ' - ', ' — '
    sep_cards: List[Dict[str, str]] = []
    sep_matched = 0
    for ln in non_empty_lines:
        parts = None
        if "|" in ln:
            parts = [p.strip() for p in ln.split("|") if p.strip()]
        elif " — " in ln:
            parts = [p.strip() for p in ln.split(" — ") if p.strip()]
        elif " - " in ln:
            parts = [p.strip() for p in ln.split(" - ") if p.strip()]

        if parts and len(parts) >= 2:
            sep_matched += 1
            if len(parts) == 2:
                a, b = parts[0], parts[1]
                if contains_cjk(b) and not contains_cjk(a):
                    hanzi, meaning = b, a
                else:
                    hanzi, meaning = a, b
                py = chinese_to_pinyin(hanzi)
                note = ""
            else:
                hanzi = parts[0]
                py = parts[1] if not contains_cjk(parts[1]) else chinese_to_pinyin(hanzi)
                meaning = parts[2]
                note = parts[3] if len(parts) > 3 else ""
            sep_cards.append(
                {
                    "hanzi": hanzi,
                    "pinyin": py,
                    "pinyinPlain": pinyin_to_plain(py),
                    "hanViet": "",
                    "pos": "Từ vựng",
                    "meaning": meaning,
                    "note": note,
                    "example": "",
                }
            )

    if sep_matched >= max(1, len(non_empty_lines) // 2):
        return sep_cards

    # Trường hợp 3: Cặp 2 dòng xen kẽ (Việt / Trung hoặc Trung / Việt)
    pair_cards: List[Dict[str, str]] = []
    for i in range(0, len(non_empty_lines) - 1, 2):
        l1, l2 = non_empty_lines[i], non_empty_lines[i + 1]
        if contains_cjk(l1) and not contains_cjk(l2):
            hanzi, meaning = l1, l2
        else:
            meaning, hanzi = l1, l2
        py = chinese_to_pinyin(hanzi)
        pair_cards.append(
            {
                "hanzi": hanzi,
                "pinyin": py,
                "pinyinPlain": pinyin_to_plain(py),
                "hanViet": "",
                "pos": "Mẫu câu" if len(hanzi) >= 6 else "Từ vựng",
                "meaning": meaning,
                "note": "",
                "example": "",
            }
        )
    return pair_cards
