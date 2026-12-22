import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Any, Callable, Dict, List, Optional

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

VIDEO_W = 1920
VIDEO_H = 1080

WIN_FONTS_DIR = Path(r"C:\Windows\Fonts")


def _load_font(candidates: List[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in candidates:
        p = WIN_FONTS_DIR / name
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _get_fonts() -> Dict[str, Any]:
    zh_bold = ["msyhbd.ttc", "msyh.ttc", "simhei.ttf", "arialbd.ttf"]
    zh_reg = ["msyh.ttc", "simhei.ttf", "arial.ttf"]
    vi_bold = ["segoeuib.ttf", "arialbd.ttf", "msyhbd.ttc"]
    vi_reg = ["segoeui.ttf", "arial.ttf", "msyh.ttc"]
    return {
        "header": _load_font(vi_bold, 30),
        "badge": _load_font(vi_bold, 26),
        "zh_xl": _load_font(zh_bold, 82),
        "zh_lg": _load_font(zh_bold, 66),
        "zh_md": _load_font(zh_bold, 52),
        "py": _load_font(vi_bold, 38),
        "py_sm": _load_font(vi_bold, 31),
        "vi": _load_font(vi_reg, 40),
        "vi_sm": _load_font(vi_reg, 33),
        "cover_title": _load_font(vi_bold, 72),
        "cover_sub": _load_font(vi_reg, 36),
        "footer": _load_font(vi_bold, 25),
    }


def _wrap_text(draw: ImageDraw.ImageDraw, text: str, font: Any, max_width: int, is_cjk: bool = False) -> List[str]:
    text = (text or "").strip()
    if not text:
        return []

    if is_cjk and " " not in text:
        lines: List[str] = []
        cur = ""
        for ch in text:
            test = cur + ch
            bbox = draw.textbbox((0, 0), test, font=font)
            if (bbox[2] - bbox[0]) <= max_width or not cur:
                cur = test
            else:
                lines.append(cur)
                cur = ch
        if cur:
            lines.append(cur)
        return lines

    words = text.split(" ")
    lines = []
    cur = ""
    for w in words:
        test = f"{cur} {w}".strip() if cur else w
        bbox = draw.textbbox((0, 0), test, font=font)
        if (bbox[2] - bbox[0]) <= max_width or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def _draw_base_canvas(title: str, progress_ratio: float = 0.0) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGB", (VIDEO_W, VIDEO_H), (11, 15, 34))
    draw = ImageDraw.Draw(img)

    # Khung nền card trung tâm sang trọng, dịu mắt khi xem YouTube lâu
    draw.rounded_rectangle(
        [(84, 110), (VIDEO_W - 84, VIDEO_H - 120)],
        radius=32,
        fill=(21, 28, 56),
        outline=(49, 65, 115),
        width=2,
    )

    # Thanh tiến trình mảnh phía trên card
    bar_x1, bar_x2 = 120, VIDEO_W - 120
    bar_y = 148
    draw.rounded_rectangle([(bar_x1, bar_y), (bar_x2, bar_y + 8)], radius=4, fill=(36, 47, 84))
    if progress_ratio > 0:
        fill_w = max(12, int((bar_x2 - bar_x1) * min(1.0, progress_ratio)))
        draw.rounded_rectangle([(bar_x1, bar_y), (bar_x1 + fill_w, bar_y + 8)], radius=4, fill=(59, 130, 246))

    return img, draw


def render_static_cover_png(
    out_png: Path,
    title: str,
    sentence_count: int,
    duration_seconds: float,
) -> None:
    fonts = _get_fonts()
    img, draw = _draw_base_canvas(title, progress_ratio=1.0)

    mins = int(round(duration_seconds)) // 60
    secs = int(round(duration_seconds)) % 60
    dur_str = f"{mins} phút {secs:02d} giây" if mins < 60 else f"{mins // 60} giờ {mins % 60:02d} phút"

    badge_txt = "LUYỆN NGHE PHẢN XẠ TIẾNG TRUNG • CN VOICE STUDIO"
    bb = draw.textbbox((0, 0), badge_txt, font=fonts["badge"])
    bw = bb[2] - bb[0]
    draw.rounded_rectangle(
        [((VIDEO_W - bw) // 2 - 28, 250), ((VIDEO_W + bw) // 2 + 28, 306)],
        radius=28,
        fill=(30, 58, 138),
    )
    draw.text(((VIDEO_W - bw) // 2, 261), badge_txt, font=fonts["badge"], fill=(147, 197, 253))

    title_lines = _wrap_text(draw, title, fonts["cover_title"], VIDEO_W - 320, is_cjk=False)[:3]
    y = 370
    for ln in title_lines:
        tb = draw.textbbox((0, 0), ln, font=fonts["cover_title"])
        tw = tb[2] - tb[0]
        draw.text(((VIDEO_W - tw) // 2, y), ln, font=fonts["cover_title"], fill=(248, 250, 252))
        y += 96

    sub_txt = f"{sentence_count} câu hội thoại Việt – Trung  •  Thời lượng: {dur_str}" if sentence_count > 0 else f"Thời lượng: {dur_str}"
    sb = draw.textbbox((0, 0), sub_txt, font=fonts["cover_sub"])
    sw = sb[2] - sb[0]
    draw.text(((VIDEO_W - sw) // 2, y + 36), sub_txt, font=fonts["cover_sub"], fill=(251, 191, 36))

    hint_txt = "Việt  ➔  Trung (Chuẩn)  ➔  Trung (Chậm)  ➔  Trung (Rất chậm)  ➔  Việt  ➔  Trung"
    hb = draw.textbbox((0, 0), hint_txt, font=fonts["footer"])
    hw = hb[2] - hb[0]
    draw.text(((VIDEO_W - hw) // 2, VIDEO_H - 195), hint_txt, font=fonts["footer"], fill=(148, 163, 184))

    img.save(out_png, format="PNG", compress_level=1)


def render_slide_png(
    out_png: Path,
    lesson_title: str,
    sentence_index: int,
    total_sentences: int,
    step_label: str,
    step_type: str,
    zh_text: str,
    pinyin_text: str,
    vi_text: str,
    fonts: Dict[str, Any],
) -> None:
    ratio = (sentence_index / max(1, total_sentences)) if total_sentences > 0 else 0.5
    img, draw = _draw_base_canvas(lesson_title, progress_ratio=ratio)

    # Top row: Lesson title (left) + Sentence counter (right)
    short_title = lesson_title if len(lesson_title) <= 48 else (lesson_title[:45] + "...")
    draw.text((124, 174), short_title, font=fonts["header"], fill=(148, 163, 184))

    cnt_txt = f"Câu {sentence_index} / {total_sentences}" if total_sentences > 0 else f"Câu #{sentence_index}"
    cb = draw.textbbox((0, 0), cnt_txt, font=fonts["header"])
    cw = cb[2] - cb[0]
    draw.text((VIDEO_W - 124 - cw, 174), cnt_txt, font=fonts["header"], fill=(96, 165, 250))

    # Step badge pill
    if step_type == "vi":
        pill_bg, pill_fg = (20, 83, 45), (134, 239, 172)
    elif step_type == "zh_slow":
        pill_bg, pill_fg = (120, 53, 15), (253, 224, 71)
    elif step_type == "zh_slower":
        pill_bg, pill_fg = (124, 45, 18), (253, 186, 116)
    else:
        pill_bg, pill_fg = (30, 58, 138), (147, 197, 253)

    sb = draw.textbbox((0, 0), step_label, font=fonts["badge"])
    sw = sb[2] - sb[0]
    draw.rounded_rectangle(
        [((VIDEO_W - sw) // 2 - 24, 232), ((VIDEO_W + sw) // 2 + 24, 284)],
        radius=26,
        fill=pill_bg,
    )
    draw.text(((VIDEO_W - sw) // 2, 241), step_label, font=fonts["badge"], fill=pill_fg)

    max_w = VIDEO_W - 280

    # 1. Chinese Hanzi (auto-scale font for long sentences)
    zh_len = len(zh_text)
    zh_font = fonts["zh_xl"] if zh_len <= 18 else (fonts["zh_lg"] if zh_len <= 34 else fonts["zh_md"])
    zh_line_h = 104 if zh_len <= 18 else (86 if zh_len <= 34 else 70)
    zh_lines = _wrap_text(draw, zh_text, zh_font, max_w, is_cjk=True)[:3]

    # 2. Pinyin
    py_font = fonts["py"] if len(pinyin_text) <= 75 else fonts["py_sm"]
    py_line_h = 52 if len(pinyin_text) <= 75 else 44
    py_lines = _wrap_text(draw, pinyin_text, py_font, max_w, is_cjk=False)[:3]

    # 3. Vietnamese translation
    vi_font = fonts["vi"] if len(vi_text) <= 85 else fonts["vi_sm"]
    vi_line_h = 56 if len(vi_text) <= 85 else 46
    vi_lines = _wrap_text(draw, vi_text, vi_font, max_w, is_cjk=False)[:3]

    total_h = (
        len(zh_lines) * zh_line_h
        + (22 + len(py_lines) * py_line_h if py_lines else 0)
        + 44
        + len(vi_lines) * vi_line_h
    )
    y = max(305, (VIDEO_H - total_h) // 2 + 20)

    for ln in zh_lines:
        bb = draw.textbbox((0, 0), ln, font=zh_font)
        w = bb[2] - bb[0]
        draw.text(((VIDEO_W - w) // 2, y), ln, font=zh_font, fill=(255, 255, 255))
        y += zh_line_h

    if py_lines:
        y += 16
        for ln in py_lines:
            bb = draw.textbbox((0, 0), ln, font=py_font)
            w = bb[2] - bb[0]
            draw.text(((VIDEO_W - w) // 2, y), ln, font=py_font, fill=(251, 191, 36))
            y += py_line_h

    # Subtle divider line
    y += 18
    draw.line([(VIDEO_W // 2 - 220, y), (VIDEO_W // 2 + 220, y)], fill=(51, 65, 105), width=2)
    y += 24

    for ln in vi_lines:
        bb = draw.textbbox((0, 0), ln, font=vi_font)
        w = bb[2] - bb[0]
        vi_color = (134, 239, 172) if step_type == "vi" else (226, 232, 240)
        draw.text(((VIDEO_W - w) // 2, y), ln, font=vi_font, fill=vi_color)
        y += vi_line_h

    footer_txt = "CN Voice Studio  •  Luyện Nghe & Phản Xạ Tiếng Trung"
    fb = draw.textbbox((0, 0), footer_txt, font=fonts["footer"])
    fw = fb[2] - fb[0]
    draw.text(((VIDEO_W - fw) // 2, VIDEO_H - 96), footer_txt, font=fonts["footer"], fill=(100, 116, 139))

    img.save(out_png, format="PNG", compress_level=1)


def _run_ffmpeg_video_encode(cmd_prefix: List[str], out_mp4: Path) -> None:
    """Ưu tiên dùng libx264 -tune stillimage -preset ultrafast (cực nhanh & nhẹ cho video slide tĩnh)."""
    video_args = [
        "-c:v",
        "libx264",
        "-tune",
        "stillimage",
        "-preset",
        "ultrafast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-r",
        "5",
        "-g",
        "50",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-shortest",
        str(out_mp4),
    ]
    proc = subprocess.run(cmd_prefix + video_args, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg xuất MP4 thất bại: {proc.stderr[-500:]}")


_LRC_PARSE_RE = re.compile(r"^\[(\d+):(\d+(?:\.\d+)?)\](.*)$")
_LRC_STRUCT_RE = re.compile(r"^#(\d+)\s*\(([^)]+)\)\s*(.*)$")


def parse_lrc_for_slides(lrc_path: Path) -> List[Dict[str, Any]]:
    """Khôi phục danh sách timeline chạy chữ từ file .lrc có sẵn trên đĩa."""
    if not lrc_path.exists():
        return []
    entries: List[Dict[str, Any]] = []
    max_s_idx = 0

    for raw in lrc_path.read_text(encoding="utf-8", errors="replace").splitlines():
        m = _LRC_PARSE_RE.match(raw.strip())
        if not m:
            continue
        t_sec = int(m.group(1)) * 60 + float(m.group(2))
        body = m.group(3).strip()
        sm = _LRC_STRUCT_RE.match(body)
        if sm:
            s_idx = int(sm.group(1))
            max_s_idx = max(max_s_idx, s_idx)
            step_info = sm.group(2).strip()
            rest = sm.group(3).strip()
            step_type = "vi" if "Việt" in step_info else ("zh_slower" if "rất chậm" in step_info else ("zh_slow" if "chậm" in step_info else "zh_normal"))
            vi_txt, zh_txt, py_txt = "", "", ""
            if step_type == "vi" and " | " in rest:
                vi_txt, zh_txt = [x.strip() for x in rest.split(" | ", 1)]
            elif " — " in rest:
                left, vi_txt = [x.strip() for x in rest.split(" — ", 1)]
                pm = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", left)
                if pm:
                    zh_txt, py_txt = pm.group(1).strip(), pm.group(2).strip()
                else:
                    zh_txt = left
            else:
                zh_txt = rest
            entries.append(
                {
                    "time_sec": t_sec,
                    "sentence_index": s_idx,
                    "step_label": f"Bước {step_info}",
                    "step_type": step_type,
                    "zh": zh_txt,
                    "pinyin": py_txt,
                    "vi": vi_txt,
                }
            )
        elif body.startswith("Câu "):
            # Dòng mở đầu câu: Câu 1: ZH (PY) — VI
            cm = re.match(r"^Câu\s+(\d+):\s*(.*)$", body)
            if cm:
                s_idx = int(cm.group(1))
                max_s_idx = max(max_s_idx, s_idx)
                rest = cm.group(2).strip()
                zh_txt, py_txt, vi_txt = rest, "", ""
                if " — " in rest:
                    left, vi_txt = [x.strip() for x in rest.split(" — ", 1)]
                    pm = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", left)
                    if pm:
                        zh_txt, py_txt = pm.group(1).strip(), pm.group(2).strip()
                    else:
                        zh_txt = left
                entries.append(
                    {
                        "time_sec": t_sec,
                        "sentence_index": s_idx,
                        "step_label": f"Mở đầu Câu {s_idx}",
                        "step_type": "intro",
                        "zh": zh_txt,
                        "pinyin": py_txt,
                        "vi": vi_txt,
                    }
                )

    for e in entries:
        e["total_sentences"] = max_s_idx
    return entries


def export_mp3_to_youtube_mp4(
    mp3_path: Path,
    out_mp4: Path,
    title: str,
    duration_seconds: float,
    sentence_count: int = 0,
    mode: str = "slides",  # "slides" | "static"
    timeline: Optional[List[Dict[str, Any]]] = None,
    on_status: Optional[Callable[[str], None]] = None,
) -> Path:
    """
    Xuất file .mp3 ra video .mp4 Full HD 1080p chuẩn YouTube (H.264 yuv420p + AAC 48kHz).
    - mode="static": 1 ảnh bìa tĩnh duy nhất, siêu nhanh.
    - mode="slides": Chạy thẻ Chữ Hán + Pinyin + Nghĩa Việt đồng bộ theo từng bước đọc.
    """
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    # Nếu chọn slides nhưng không có timeline -> thử đọc từ file .lrc cùng tên, nếu vẫn không có -> về static
    effective_timeline = timeline or []
    if mode == "slides" and not effective_timeline:
        lrc_candidate = mp3_path.with_suffix(".lrc")
        if lrc_candidate.exists():
            effective_timeline = parse_lrc_for_slides(lrc_candidate)
            if effective_timeline and sentence_count <= 0:
                sentence_count = effective_timeline[0].get("total_sentences", 0)

    use_slides = mode == "slides" and len(effective_timeline) > 0

    with tempfile.TemporaryDirectory(dir=str(out_mp4.parent)) as tmp_dir:
        td = Path(tmp_dir)

        if not use_slides:
            if on_status:
                on_status(f"🎬 Đang dựng video YouTube 1080p (Bìa tĩnh) cho {mp3_path.name}...")
            cover_png = td / "cover.png"
            render_static_cover_png(
                out_png=cover_png,
                title=title,
                sentence_count=sentence_count,
                duration_seconds=duration_seconds,
            )
            cmd_prefix = [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-loop",
                "1",
                "-framerate",
                "2",
                "-i",
                str(cover_png),
                "-i",
                str(mp3_path),
            ]
            _run_ffmpeg_video_encode(cmd_prefix, out_mp4)
            return out_mp4

        # Chế độ Slides chạy chữ đồng bộ từng bước
        fonts = _get_fonts()
        total_sents = sentence_count or max((int(item.get("sentence_index", 1)) for item in effective_timeline), default=1)
        concat_lines: List[str] = ["ffconcat version 1.0"]

        if on_status:
            on_status(f"🎬 Đang vẽ {len(effective_timeline)} khung hình thẻ chữ Full HD 1080p cho YouTube...")

        # Nếu có khoảng thời gian đầu trước item 0 > 0.05s, vẽ bìa mở đầu ngắn
        first_t = float(effective_timeline[0].get("time_sec", 0.0))
        if first_t > 0.05:
            intro_png = td / "slide_intro.png"
            render_static_cover_png(intro_png, title, total_sents, duration_seconds)
            concat_lines.append(f"file '{intro_png.name}'")
            concat_lines.append(f"duration {first_t:.3f}")

        last_png_name = ""
        n_items = len(effective_timeline)
        for idx, item in enumerate(effective_timeline):
            t_cur = float(item.get("time_sec", 0.0))
            t_next = (
                float(effective_timeline[idx + 1].get("time_sec", t_cur + 1.0))
                if idx + 1 < n_items
                else max(t_cur + 0.5, duration_seconds + 0.5)
            )
            seg_dur = max(0.08, t_next - t_cur)

            slide_png = td / f"slide_{idx:05d}.png"
            render_slide_png(
                out_png=slide_png,
                lesson_title=title,
                sentence_index=int(item.get("sentence_index", 1)),
                total_sentences=total_sents,
                step_label=str(item.get("step_label", "")),
                step_type=str(item.get("step_type", "zh_normal")),
                zh_text=str(item.get("zh", "")),
                pinyin_text=str(item.get("pinyin", "")),
                vi_text=str(item.get("vi", "")),
                fonts=fonts,
            )
            last_png_name = slide_png.name
            concat_lines.append(f"file '{slide_png.name}'")
            concat_lines.append(f"duration {seg_dur:.3f}")

        # Theo đặc tả FFmpeg concat demuxer, lặp lại dòng file cuối cùng để đảm bảo duration cuối không bị cắt
        if last_png_name:
            concat_lines.append(f"file '{last_png_name}'")

        concat_txt = td / "slides.ffconcat"
        concat_txt.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")

        if on_status:
            on_status(f"🎬 Đang ghép âm thanh & nén Video MP4 1080p chuẩn YouTube ({mp3_path.stem}.mp4)...")

        cmd_prefix = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-i",
            str(mp3_path),
        ]
        _run_ffmpeg_video_encode(cmd_prefix, out_mp4)

    return out_mp4
