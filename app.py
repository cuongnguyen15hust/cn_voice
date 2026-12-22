import argparse
import asyncio
from datetime import datetime
import json
from pathlib import Path
import re
import time
from typing import Any, Dict, List
import uuid
import webbrowser

from aiohttp import web

from core.local_gpu_tts import LOCAL_GPU_MANAGER, LOCAL_VI_VOICES, LOCAL_ZH_VOICES
from core.mp4_exporter import export_mp3_to_youtube_mp4
from core.mp3_builder import (
    CBR_BITRATE_BPS,
    CHIME_MP3_PATH,
    PRESETS,
    STEP_TYPES_META,
    VI_VOICES,
    ZH_VOICES,
    BuildConfig,
    build_lesson_bundle,
    default_steps,
    format_rate,
    synthesize_single_any_engine,
)
from core.parser import chinese_to_pinyin, normalize_pairs_payload, parse_dialogue_text
from core.vocab_store import VocabStore, parse_vocab_import_text

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
OUTPUT_DIR = BASE_DIR / "output"
CACHE_DIR = OUTPUT_DIR / ".cache"
PROJECTS_DIR = BASE_DIR / "projects"
VOCAB_STORE = VocabStore(PROJECTS_DIR)

JOBS: Dict[str, Dict[str, Any]] = {}
_LRC_LINE_RE = re.compile(r"^\[(\d+):(\d+(?:\.\d+)?)\](.*)$")


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", (name or "").strip())
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._")
    if not cleaned:
        cleaned = f"cn_voice_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    for ext in (".mp3", ".mp4", ".lrc", ".zip"):
        if cleaned.lower().endswith(ext):
            cleaned = cleaned[: -len(ext)]
    return cleaned


def parse_lrc_to_timeline(lrc_path: Path) -> List[Dict[str, Any]]:
    if not lrc_path.exists():
        return []
    items: List[Dict[str, Any]] = []
    for raw_line in lrc_path.read_text(encoding="utf-8", errors="replace").splitlines():
        m = _LRC_LINE_RE.match(raw_line.strip())
        if not m:
            continue
        mins = int(m.group(1))
        secs = float(m.group(2))
        lyric = m.group(3).strip()
        items.append({"time_sec": round(mins * 60 + secs, 2), "raw_lyric": lyric})
    return items


def list_recent_outputs() -> List[Dict[str, Any]]:
    if not OUTPUT_DIR.exists():
        return []
    items = []
    for f in sorted(OUTPUT_DIR.glob("*.mp3"), key=lambda p: p.stat().st_mtime, reverse=True)[:20]:
        size = f.stat().st_size
        duration = round((size * 8.0) / CBR_BITRATE_BPS, 1)
        lrc_file = f.with_suffix(".lrc")
        has_lrc = lrc_file.exists()
        mp4_file = f.with_suffix(".mp4")
        has_mp4 = mp4_file.exists()
        items.append(
            {
                "filename": f.name,
                "full_path": str(f),
                "total_bytes": size,
                "duration_seconds": duration,
                "created_at": datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
                "stream_url": f"/api/files/{f.name}",
                "download_url": f"/api/files/{f.name}?download=1",
                "has_lrc": has_lrc,
                "lrc_filename": lrc_file.name if has_lrc else None,
                "lrc_download_url": f"/api/files/{lrc_file.name}?download=1" if has_lrc else None,
                "lrc_timeline_url": f"/api/lrc/{lrc_file.name}" if has_lrc else None,
                "has_mp4": has_mp4,
                "mp4_filename": mp4_file.name if has_mp4 else None,
                "mp4_stream_url": f"/api/files/{mp4_file.name}" if has_mp4 else None,
                "mp4_download_url": f"/api/files/{mp4_file.name}?download=1" if has_mp4 else None,
                "mp4_bytes": mp4_file.stat().st_size if has_mp4 else 0,
            }
        )
    return items


def list_saved_projects() -> List[Dict[str, Any]]:
    if not PROJECTS_DIR.exists():
        return []
    items: List[Dict[str, Any]] = []
    for p in sorted(PROJECTS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            items.append(
                {
                    "id": data.get("id", p.stem),
                    "name": data.get("name", p.stem),
                    "sentence_count": len(data.get("pairs", [])),
                    "updated_at": data.get("updated_at", ""),
                }
            )
        except Exception:
            continue
    return items


async def handle_index(_request: web.Request) -> web.StreamResponse:
    resp = web.FileResponse(STATIC_DIR / "index.html")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


async def handle_config(_request: web.Request) -> web.Response:
    gpu_info = LOCAL_GPU_MANAGER.get_gpu_status()
    default_engine = "local_gpu" if gpu_info.get("available") else "edge_online"
    return web.json_response(
        {
            "gpu_status": gpu_info,
            "local_vi_voices": LOCAL_VI_VOICES,
            "local_zh_voices": LOCAL_ZH_VOICES,
            "vi_voices": VI_VOICES,
            "zh_voices": ZH_VOICES,
            "presets": PRESETS,
            "step_types": STEP_TYPES_META,
            "defaults": {
                "tts_engine": default_engine,
                "vi_voice": "Trúc Ly" if default_engine == "local_gpu" else "vi-VN-HoaiMyNeural",
                "zh_voice": "zf_xiaoxiao" if default_engine == "local_gpu" else "zh-CN-XiaoxiaoNeural",
                "zh_voice_2": "zm_yunxi" if default_engine == "local_gpu" else "zh-CN-YunxiNeural",
                "zh_voice_mode": "single",
                "vi_rate": 0,
                "zh_normal_rate": 0,
                "zh_slow_rate": -25,
                "zh_slower_rate": -45,
                "pause_mode": "fixed",
                "step_pause_sec": 3.0,
                "dynamic_multiplier": 1.2,
                "sentence_pause_sec": 5.0,
                "intro_mode": "none",
                "split_size": 0,
                "export_lrc": True,
                "mp4_mode": "none",
                "steps": default_steps(),
            },
            "output_dir": str(OUTPUT_DIR),
            "recent_files": list_recent_outputs(),
            "projects": list_saved_projects(),
        }
    )


async def handle_parse(request: web.Request) -> web.Response:
    payload = await request.json()
    raw_text = str(payload.get("text", ""))
    pairs, warnings = parse_dialogue_text(raw_text)
    return web.json_response(
        {
            "count": len(pairs),
            "pairs": [p.to_dict() for p in pairs],
            "warnings": warnings,
        }
    )


async def handle_pinyin(request: web.Request) -> web.Response:
    payload = await request.json()
    zh = str(payload.get("zh", ""))
    return web.json_response({"pinyin": chinese_to_pinyin(zh)})


async def handle_chime(_request: web.Request) -> web.StreamResponse:
    if not CHIME_MP3_PATH.exists():
        return web.json_response({"error": "Chưa có file chuông."}, status=404)
    return web.FileResponse(CHIME_MP3_PATH)


async def handle_preview(request: web.Request) -> web.Response:
    payload = await request.json()
    text = str(payload.get("text", "")).strip()
    voice = str(payload.get("voice", "zf_xiaoxiao")).strip()
    rate = int(payload.get("rate", 0))
    tts_engine = str(payload.get("tts_engine", "local_gpu")).strip()
    if not text:
        return web.json_response({"error": "Nội dung nghe thử không được để trống."}, status=400)

    try:
        mp3_bytes = await synthesize_single_any_engine(
            text=text,
            voice=voice,
            rate_str=format_rate(rate),
            cache_dir=CACHE_DIR,
            tts_engine=tts_engine,
        )
        return web.Response(body=mp3_bytes, content_type="audio/mpeg")
    except Exception as exc:
        return web.json_response({"error": str(exc)}, status=500)


# --- Quản lý bộ bài học (Projects) ---


async def handle_list_projects(_request: web.Request) -> web.Response:
    return web.json_response({"projects": list_saved_projects()})


async def handle_save_project(request: web.Request) -> web.Response:
    payload = await request.json()
    name = str(payload.get("name", "")).strip()
    if not name:
        return web.json_response({"error": "Vui lòng nhập tên bộ bài học."}, status=400)

    proj_id = sanitize_filename(str(payload.get("id", "")) or name).lower()
    if not proj_id:
        proj_id = uuid.uuid4().hex[:10]

    raw_pairs = payload.get("pairs")
    raw_text = str(payload.get("text", ""))
    if isinstance(raw_pairs, list) and raw_pairs:
        pairs = [p.to_dict() for p in normalize_pairs_payload(raw_pairs)]
    else:
        parsed_pairs, _ = parse_dialogue_text(raw_text)
        pairs = [p.to_dict() for p in parsed_pairs]

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    doc = {
        "id": proj_id,
        "name": name,
        "text": raw_text,
        "pairs": pairs,
        "settings": payload.get("settings", {}),
        "updated_at": now_str,
    }
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    proj_file = PROJECTS_DIR / f"{proj_id}.json"
    proj_file.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")

    return web.json_response(
        {
            "ok": True,
            "project": {
                "id": proj_id,
                "name": name,
                "sentence_count": len(pairs),
                "updated_at": now_str,
            },
            "projects": list_saved_projects(),
        }
    )


async def handle_get_project(request: web.Request) -> web.Response:
    proj_id = sanitize_filename(request.match_info["project_id"]).lower()
    proj_file = PROJECTS_DIR / f"{proj_id}.json"
    if not proj_file.exists():
        return web.json_response({"error": "Không tìm thấy bài học đã lưu."}, status=404)
    data = json.loads(proj_file.read_text(encoding="utf-8"))
    return web.json_response(data)


async def handle_delete_project(request: web.Request) -> web.Response:
    proj_id = sanitize_filename(request.match_info["project_id"]).lower()
    proj_file = PROJECTS_DIR / f"{proj_id}.json"
    if proj_file.exists():
        proj_file.unlink(missing_ok=True)
    return web.json_response({"ok": True, "projects": list_saved_projects()})


# --- Quản lý Kho Từ Vựng Động & Tiến Độ SRS (HanziLet Pro) ---


async def handle_vocab_get_state(_request: web.Request) -> web.Response:
    return web.json_response(
        {
            "custom_sets": VOCAB_STORE.load_custom_sets(),
            "progress": VOCAB_STORE.load_progress(),
        }
    )


async def handle_vocab_save_progress(request: web.Request) -> web.Response:
    payload = await request.json()
    if not isinstance(payload, dict):
        return web.json_response({"error": "Dữ liệu tiến độ không hợp lệ."}, status=400)
    VOCAB_STORE.save_progress(payload)
    return web.json_response({"ok": True})


async def handle_vocab_upsert_set(request: web.Request) -> web.Response:
    payload = await request.json()
    try:
        saved = VOCAB_STORE.upsert_custom_set(payload)
        return web.json_response(
            {
                "ok": True,
                "set": saved,
                "custom_sets": VOCAB_STORE.load_custom_sets(),
            }
        )
    except ValueError as exc:
        return web.json_response({"error": str(exc)}, status=400)


async def handle_vocab_delete_set(request: web.Request) -> web.Response:
    set_id = request.match_info["set_id"].strip()
    remaining = VOCAB_STORE.delete_custom_set(set_id)
    return web.json_response({"ok": True, "custom_sets": remaining})


async def handle_vocab_import_parse(request: web.Request) -> web.Response:
    payload = await request.json()
    raw_text = str(payload.get("text", ""))
    cards = parse_vocab_import_text(raw_text)
    return web.json_response({"count": len(cards), "cards": cards})


# --- Tiến trình tạo MP3 / LRC / ZIP ---


async def handle_create_job(request: web.Request) -> web.Response:
    payload = await request.json()
    warnings: List[str] = []

    raw_pairs = payload.get("pairs")
    if isinstance(raw_pairs, list) and len(raw_pairs) > 0:
        pairs = normalize_pairs_payload(raw_pairs)
    else:
        raw_text = str(payload.get("text", ""))
        pairs, warnings = parse_dialogue_text(raw_text)

    if not pairs:
        return web.json_response(
            {"error": "Không tìm thấy cặp câu Việt - Trung hợp lệ nào. Vui lòng kiểm tra lại dữ liệu nhập."},
            status=400,
        )

    raw_steps = payload.get("steps")
    if not isinstance(raw_steps, list) or not raw_steps:
        steps = default_steps()
    else:
        steps = []
        for s in raw_steps:
            st = str(s.get("type", ""))
            if st in STEP_TYPES_META:
                p_val = s.get("pause_sec")
                p_sec = float(p_val) if (p_val is not None and p_val != "") else None
                steps.append({"type": st, "pause_sec": p_sec})
        if not steps:
            steps = default_steps()

    gpu_ok = bool(LOCAL_GPU_MANAGER.get_gpu_status().get("available"))
    req_engine = str(payload.get("tts_engine", "local_gpu" if gpu_ok else "edge_online"))
    if req_engine not in ("local_gpu", "edge_online"):
        req_engine = "local_gpu" if gpu_ok else "edge_online"

    mp4_mode = str(payload.get("mp4_mode", "none")).strip()
    if mp4_mode not in ("none", "slides", "static"):
        mp4_mode = "none"

    config = BuildConfig(
        tts_engine=req_engine,
        vi_voice=str(payload.get("vi_voice", "Trúc Ly" if req_engine == "local_gpu" else "vi-VN-HoaiMyNeural")),
        zh_voice=str(payload.get("zh_voice", "zf_xiaoxiao" if req_engine == "local_gpu" else "zh-CN-XiaoxiaoNeural")),
        zh_voice_2=str(payload.get("zh_voice_2", "zm_yunxi" if req_engine == "local_gpu" else "zh-CN-YunxiNeural")),
        zh_voice_mode=str(payload.get("zh_voice_mode", "single")),
        vi_rate=max(-70, min(70, int(payload.get("vi_rate", 0)))),
        zh_normal_rate=max(-70, min(70, int(payload.get("zh_normal_rate", 0)))),
        zh_slow_rate=max(-75, min(50, int(payload.get("zh_slow_rate", -25)))),
        zh_slower_rate=max(-80, min(50, int(payload.get("zh_slower_rate", -45)))),
        pause_mode=str(payload.get("pause_mode", "fixed")),
        step_pause_sec=max(0.0, min(30.0, float(payload.get("step_pause_sec", 3.0)))),
        dynamic_multiplier=max(0.5, min(4.0, float(payload.get("dynamic_multiplier", 1.2)))),
        sentence_pause_sec=max(0.0, min(60.0, float(payload.get("sentence_pause_sec", 5.0)))),
        intro_mode=str(payload.get("intro_mode", "none")),
        split_size=max(0, min(500, int(payload.get("split_size", 0)))),
        export_lrc=bool(payload.get("export_lrc", True)),
        mp4_mode=mp4_mode,
        video_title=str(payload.get("video_title", "") or payload.get("filename", "")).strip(),
        steps=steps,
        concurrency=2,
    )

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    user_fname = str(payload.get("filename", "")).strip()
    if user_fname:
        base_stem = sanitize_filename(user_fname)
        if (OUTPUT_DIR / f"{base_stem}.mp3").exists() or list(OUTPUT_DIR.glob(f"{base_stem}_phan_*.mp3")):
            base_stem = f"{base_stem}_{timestamp}"
    else:
        base_stem = f"luyen_nghe_{len(pairs)}_cau_{timestamp}"

    job_id = uuid.uuid4().hex[:12]
    cancel_event = asyncio.Event()
    started_at = time.time()

    job_state: Dict[str, Any] = {
        "job_id": job_id,
        "status": "running",
        "percent": 0,
        "completed_clips": 0,
        "total_clips": len(pairs) * 4,
        "current_sentence": 0,
        "sentence_count": len(pairs),
        "message": f"Khởi tạo tiến trình cho {len(pairs)} cặp câu...",
        "warnings": warnings,
        "started_at": started_at,
        "result": None,
        "error": None,
        "_cancel_event": cancel_event,
        "_task": None,
    }
    JOBS[job_id] = job_state

    def on_progress(done: int, total: int, sentence_idx: int, msg: str) -> None:
        job_state["completed_clips"] = done
        job_state["total_clips"] = total
        job_state["current_sentence"] = sentence_idx
        job_state["percent"] = round((done / max(1, total)) * 96)
        job_state["message"] = msg

    async def runner() -> None:
        try:
            bundle = await build_lesson_bundle(
                pairs=pairs,
                config=config,
                output_dir=OUTPUT_DIR,
                base_stem=base_stem,
                cache_dir=CACHE_DIR,
                on_progress=on_progress,
                cancel_event=cancel_event,
            )

            parts_payload = []
            for p in bundle["parts"]:
                mp3_p: Path = p["mp3_path"]
                lrc_p: Path | None = p["lrc_path"]
                mp4_p: Path | None = p.get("mp4_path")
                has_lrc = bool(lrc_p and lrc_p.exists())
                has_mp4 = bool(mp4_p and mp4_p.exists())
                parts_payload.append(
                    {
                        "filename": mp3_p.name,
                        "full_path": str(mp3_p),
                        "stream_url": f"/api/files/{mp3_p.name}",
                        "download_url": f"/api/files/{mp3_p.name}?download=1",
                        "has_lrc": has_lrc,
                        "lrc_filename": lrc_p.name if has_lrc else None,
                        "lrc_download_url": f"/api/files/{lrc_p.name}?download=1" if has_lrc else None,
                        "has_mp4": has_mp4,
                        "mp4_filename": mp4_p.name if has_mp4 else None,
                        "mp4_stream_url": f"/api/files/{mp4_p.name}" if has_mp4 else None,
                        "mp4_download_url": f"/api/files/{mp4_p.name}?download=1" if has_mp4 else None,
                        "mp4_bytes": p.get("mp4_bytes", 0),
                        "total_bytes": p["total_bytes"],
                        "duration_seconds": p["duration_seconds"],
                        "sentence_count": p["sentence_count"],
                        "start_index": p["start_index"],
                        "end_index": p["end_index"],
                        "timeline": p["timeline"],
                    }
                )

            zip_p: Path | None = bundle["zip_path"]
            has_zip = bool(zip_p and zip_p.exists())

            suffix_tags = ["MP3"]
            if config.export_lrc:
                suffix_tags.append("LRC")
            if config.mp4_mode != "none":
                suffix_tags.append("MP4 YouTube")

            job_state["status"] = "completed"
            job_state["percent"] = 100
            job_state["message"] = (
                f"Hoàn tất! Đã xuất {bundle['sentence_count']} câu "
                f"({bundle['part_count']} phần {' + '.join(suffix_tags)})"
            )
            job_state["result"] = {
                "part_count": bundle["part_count"],
                "sentence_count": bundle["sentence_count"],
                "total_bytes": bundle["total_bytes"],
                "duration_seconds": bundle["duration_seconds"],
                "output_dir": str(OUTPUT_DIR),
                "has_zip": has_zip,
                "zip_filename": zip_p.name if has_zip else None,
                "zip_download_url": f"/api/files/{zip_p.name}?download=1" if has_zip else None,
                "parts": parts_payload,
            }
        except asyncio.CancelledError:
            job_state["status"] = "cancelled"
            job_state["message"] = "Đã hủy tiến trình tạo file MP3."
        except Exception as exc:
            job_state["status"] = "failed"
            job_state["error"] = str(exc)
            job_state["message"] = f"Lỗi: {exc}"

    job_state["_task"] = asyncio.create_task(runner())
    return web.json_response(
        {
            "job_id": job_id,
            "sentence_count": len(pairs),
            "warnings": warnings,
        }
    )


def serialize_job(job: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "job_id": job["job_id"],
        "status": job["status"],
        "percent": job["percent"],
        "completed_clips": job["completed_clips"],
        "total_clips": job["total_clips"],
        "current_sentence": job["current_sentence"],
        "sentence_count": job["sentence_count"],
        "message": job["message"],
        "warnings": job["warnings"],
        "elapsed_sec": round(time.time() - job["started_at"], 1),
        "result": job["result"],
        "error": job["error"],
    }


async def handle_get_job(request: web.Request) -> web.Response:
    job_id = request.match_info["job_id"]
    job = JOBS.get(job_id)
    if not job:
        return web.json_response({"error": "Không tìm thấy tiến trình."}, status=404)
    return web.json_response(serialize_job(job))


async def handle_cancel_job(request: web.Request) -> web.Response:
    job_id = request.match_info["job_id"]
    job = JOBS.get(job_id)
    if not job:
        return web.json_response({"error": "Không tìm thấy tiến trình."}, status=404)
    if job["status"] == "running":
        job["_cancel_event"].set()
        task = job.get("_task")
        if task and not task.done():
            task.cancel()
    return web.json_response({"ok": True})


async def handle_convert_mp4(request: web.Request) -> web.Response:
    """Chuyển đổi nhanh một file .mp3 đã có sẵn trong output/ sang video .mp4 chuẩn YouTube."""
    payload = await request.json()
    filename = Path(str(payload.get("filename", ""))).name
    mp3_path = OUTPUT_DIR / filename
    if not mp3_path.exists() or mp3_path.suffix.lower() != ".mp3":
        return web.json_response({"error": "Không tìm thấy file MP3 gốc để chuyển đổi."}, status=404)

    mode = str(payload.get("mode", "slides")).strip()
    if mode not in ("slides", "static"):
        mode = "slides"

    title = str(payload.get("title", "")).strip() or mp3_path.stem.replace("_", " ")
    duration_sec = round((mp3_path.stat().st_size * 8.0) / CBR_BITRATE_BPS, 2)
    out_mp4 = mp3_path.with_suffix(".mp4")

    try:
        await asyncio.to_thread(
            export_mp3_to_youtube_mp4,
            mp3_path,
            out_mp4,
            title,
            duration_sec,
            0,
            mode,
            None,
            None,
        )
        return web.json_response(
            {
                "ok": True,
                "mp4_filename": out_mp4.name,
                "mp4_full_path": str(out_mp4),
                "mp4_stream_url": f"/api/files/{out_mp4.name}",
                "mp4_download_url": f"/api/files/{out_mp4.name}?download=1",
                "mp4_bytes": out_mp4.stat().st_size,
                "recent_files": list_recent_outputs(),
            }
        )
    except Exception as exc:
        return web.json_response({"error": str(exc)}, status=500)


async def handle_get_lrc_timeline(request: web.Request) -> web.Response:
    filename = Path(request.match_info["filename"]).name
    lrc_path = OUTPUT_DIR / filename
    if not lrc_path.exists() or lrc_path.suffix.lower() != ".lrc":
        return web.json_response({"error": "Không tìm thấy file LRC."}, status=404)
    return web.json_response({"timeline": parse_lrc_to_timeline(lrc_path)})


async def handle_serve_file(request: web.Request) -> web.StreamResponse:
    filename = Path(request.match_info["filename"]).name
    file_path = OUTPUT_DIR / filename
    if not file_path.exists() or not file_path.is_file():
        return web.json_response({"error": "File không tồn tại."}, status=404)

    headers = {}
    if request.query.get("download") == "1":
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return web.FileResponse(path=file_path, headers=headers)


def create_app() -> web.Application:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)

    app = web.Application(client_max_size=15 * 1024 * 1024)
    app.router.add_get("/", handle_index)
    app.router.add_static("/static", STATIC_DIR, show_index=False)
    app.router.add_get("/api/config", handle_config)
    app.router.add_post("/api/parse", handle_parse)
    app.router.add_post("/api/pinyin", handle_pinyin)
    app.router.add_get("/api/chime", handle_chime)
    app.router.add_post("/api/preview", handle_preview)
    app.router.add_get("/api/projects", handle_list_projects)
    app.router.add_post("/api/projects", handle_save_project)
    app.router.add_get("/api/projects/{project_id}", handle_get_project)
    app.router.add_delete("/api/projects/{project_id}", handle_delete_project)
    app.router.add_get("/api/vocab/state", handle_vocab_get_state)
    app.router.add_post("/api/vocab/progress", handle_vocab_save_progress)
    app.router.add_post("/api/vocab/sets", handle_vocab_upsert_set)
    app.router.add_delete("/api/vocab/sets/{set_id}", handle_vocab_delete_set)
    app.router.add_post("/api/vocab/import-parse", handle_vocab_import_parse)
    app.router.add_post("/api/jobs", handle_create_job)
    app.router.add_get("/api/jobs/{job_id}", handle_get_job)
    app.router.add_post("/api/jobs/{job_id}/cancel", handle_cancel_job)
    app.router.add_post("/api/convert-mp4", handle_convert_mp4)
    app.router.add_get("/api/lrc/{filename}", handle_get_lrc_timeline)
    app.router.add_get("/api/files/{filename}", handle_serve_file)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="CN Voice Studio - Tạo MP3 & LRC luyện nghe hội thoại Việt - Trung")
    parser.add_argument("--host", default="127.0.0.1", help="Host lắng nghe (mặc định: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Cổng chạy server (mặc định: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Không tự động mở trình duyệt")
    args = parser.parse_args()

    url = f"http://{args.host}:{args.port}"
    print("=" * 64)
    print(f"  CN Voice Studio v2 đang chạy tại: {url}")
    print(f"  Thư mục xuất file MP3 / LRC / ZIP: {OUTPUT_DIR}")
    print(f"  Thư mục lưu bộ bài học (Projects): {PROJECTS_DIR}")
    print("  Nhấn Ctrl+C để dừng ứng dụng.")
    print("=" * 64)

    if not args.no_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    web.run_app(create_app(), host=args.host, port=args.port, print=None)


if __name__ == "__main__":
    main()
