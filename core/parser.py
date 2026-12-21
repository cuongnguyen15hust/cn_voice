from dataclasses import asdict, dataclass
import re
from typing import Any, Dict, List, Tuple

from pypinyin import Style, load_phrases_dict, pinyin

# Bổ sung từ điển cụm từ ly hợp & bổ ngữ trình độ phổ biến để Pinyin chuẩn ngữ cảnh hội thoại
load_phrases_dict(
    {
        "睡不好觉": [["shuì"], ["bù"], ["hǎo"], ["jiào"]],
        "睡好觉": [["shuì"], ["hǎo"], ["jiào"]],
        "睡不着觉": [["shuì"], ["bù"], ["zháo"], ["jiào"]],
        "睡午觉": [["shuì"], ["wǔ"], ["jiào"]],
        "午觉": [["wǔ"], ["jiào"]],
        "一觉": [["yī"], ["jiào"]],
        "起得": [["qǐ"], ["de"]],
        "说得": [["shuō"], ["de"]],
        "做得": [["zuò"], ["de"]],
        "写得": [["xiě"], ["de"]],
        "跑得": [["pǎo"], ["de"]],
        "走得": [["zǒu"], ["de"]],
        "吃得": [["chī"], ["de"]],
        "学得": [["xué"], ["de"]],
        "听得": [["tīng"], ["de"]],
        "看得": [["kàn"], ["de"]],
        "玩得": [["wán"], ["de"]],
        "过得": [["guò"], ["de"]],
    }
)


@dataclass
class DialoguePair:
    index: int
    vi: str
    zh: str
    pinyin: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_PUNCT_MAP = {
    "，": ",",
    "。": ".",
    "！": "!",
    "？": "?",
    "；": ";",
    "：": ":",
    "、": ",",
    "“": '"',
    "”": '"',
    "‘": "'",
    "’": "'",
    "（": "(",
    "）": ")",
}


def contains_cjk(text: str) -> bool:
    return bool(_CJK_RE.search(text))


def chinese_to_pinyin(zh_text: str) -> str:
    """Chuyển câu chữ Hán sang Pinyin có dấu thanh điệu, căn khoảng trắng gọn đẹp."""
    if not zh_text or not zh_text.strip():
        return ""
    tokens = pinyin(zh_text.strip(), style=Style.TONE, errors="default")
    out: List[str] = []
    for item in tokens:
        if not item:
            continue
        seg = item[0]
        # Chuẩn hóa dấu câu tiếng Trung sang dấu câu Latin gọn gàng trong Pinyin
        mapped = "".join(_PUNCT_MAP.get(ch, ch) for ch in seg).strip()
        if not mapped:
            continue
        if mapped in {",", ".", "!", "?", ";", ":", ")"} and out:
            out[-1] = out[-1] + mapped
        elif out and out[-1].endswith("("):
            out[-1] = out[-1] + mapped
        else:
            out.append(mapped)
    return " ".join(out)


def parse_dialogue_text(raw_text: str) -> Tuple[List[DialoguePair], List[str]]:
    """
    Phân tích văn bản đầu vào dạng xen kẽ:
      Dòng lẻ (1, 3, 5...): Tiếng Việt
      Dòng chẵn (2, 4, 6...): Tiếng Trung (Chữ Hán)

    Tự động bỏ qua dòng trống, dọn khoảng trắng và sinh Pinyin cho từng câu tiếng Trung.
    """
    warnings: List[str] = []
    if not raw_text or not raw_text.strip():
        return [], warnings

    text = raw_text.strip()
    if len(text) >= 2 and text.startswith('"') and text.endswith('"') and text.count('"') == 2:
        text = text[1:-1].strip()

    lines: List[Tuple[int, str]] = []
    for raw_line_no, line in enumerate(text.splitlines(), start=1):
        cleaned = line.strip()
        if not cleaned:
            continue
        lines.append((raw_line_no, cleaned))

    if len(lines) % 2 != 0:
        last_line_no, last_content = lines[-1]
        preview = last_content[:45] + ("..." if len(last_content) > 45 else "")
        warnings.append(
            f"Tổng số dòng khác rỗng đang là số lẻ ({len(lines)} dòng). "
            f"Dòng cuối (dòng {last_line_no}: \"{preview}\") chưa có dòng cặp tương ứng và sẽ bị bỏ qua nếu không bổ sung."
        )

    pairs: List[DialoguePair] = []
    pair_count = len(lines) // 2
    for i in range(pair_count):
        vi_line_no, vi_text = lines[2 * i]
        zh_line_no, zh_text = lines[2 * i + 1]

        if contains_cjk(vi_text) and not contains_cjk(zh_text):
            warnings.append(
                f"Cặp câu #{i + 1} (dòng {vi_line_no}-{zh_line_no}): Có vẻ thứ tự Việt / Trung đang bị đảo ngược."
            )
        elif not contains_cjk(zh_text):
            warnings.append(
                f"Cặp câu #{i + 1} (dòng {zh_line_no}): Không tìm thấy chữ Hán ở dòng tiếng Trung (\"{zh_text[:40]}\")."
            )

        pairs.append(
            DialoguePair(
                index=i + 1,
                vi=vi_text,
                zh=zh_text,
                pinyin=chinese_to_pinyin(zh_text),
            )
        )

    return pairs, warnings


def normalize_pairs_payload(raw_pairs: List[Dict[str, Any]]) -> List[DialoguePair]:
    """Chuẩn hóa danh sách cặp câu gửi trực tiếp từ bảng chỉnh sửa trên giao diện."""
    result: List[DialoguePair] = []
    for idx, item in enumerate(raw_pairs, start=1):
        vi = str(item.get("vi", "")).strip()
        zh = str(item.get("zh", "")).strip()
        if not vi and not zh:
            continue
        py = str(item.get("pinyin", "")).strip() or chinese_to_pinyin(zh)
        result.append(DialoguePair(index=idx, vi=vi, zh=zh, pinyin=py))
    return result
