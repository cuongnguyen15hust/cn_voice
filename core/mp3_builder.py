import asyncio
from dataclasses import dataclass, field
import hashlib
from pathlib import Path
import random
import re
import time
from typing import Any, Callable, Dict, List, Optional, Tuple
import zipfile

import aiohttp
import edge_tts
from edge_tts.drm import DRM
from edge_tts.exceptions import ConnectionClosedBeforeAudio, IncompleteAudio, NoAudioReceived

from core.local_gpu_tts import (
    LOCAL_GPU_MANAGER,
    LOCAL_VI_VOICES,
    LOCAL_ZH_VOICES,
    map_to_local_vi_voice,
    map_to_local_zh_voice,
    normalize_zh_punctuation,
    rate_str_to_speed,
)
from core.mp4_exporter import export_mp3_to_youtube_mp4
from core.parser import DialoguePair, contains_cjk

# Chuẩn MPEG-2 Layer III do Edge TTS xuất ra (audio-24khz-48kbitrate-mono-mp3):
# - Sample rate: 24,000 Hz | Bitrate: 48,000 bps (CBR) | Mono
# - Thời lượng 1 frame = 576 / 24000 = 0.024s (24ms) | Kích thước 1 frame = 144 bytes
FRAME_DURATION_SEC = 0.024
FRAME_SIZE_BYTES = 144
CBR_BITRATE_BPS = 48000

SILENT_MP3_FRAME: bytes = (
    b"\xff\xf3\x64\xc4"
    b"\x00\x00\x00\x03\x48\x00\x00\x00\x00"
    + (b"\x55" * 131)
)
assert len(SILENT_MP3_FRAME) == FRAME_SIZE_BYTES

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
CHIME_MP3_PATH = ASSETS_DIR / "chime_sentence.mp3"

VI_VOICES = [
    {"id": "vi-VN-HoaiMyNeural", "label": "Hoài My (Nữ - Tự nhiên, rõ ràng)"},
    {"id": "vi-VN-NamMinhNeural", "label": "Nam Minh (Nam - Trầm ấm)"},
]

ZH_VOICES = [
    {"id": "zh-CN-XiaoxiaoNeural", "label": "Xiaoxiao 晓晓 (Nữ - Phổ thông chuẩn, tự nhiên)"},
    {"id": "zh-CN-YunxiNeural", "label": "Yunxi 云希 (Nam - Trẻ trung, phát âm rõ)"},
    {"id": "zh-CN-YunjianNeural", "label": "Yunjian 云健 (Nam - Trầm, dứt khoát)"},
    {"id": "zh-CN-XiaoyiNeural", "label": "Xiaoyi 晓伊 (Nữ - Nhẹ nhàng)"},
    {"id": "zh-TW-HsiaoChenNeural", "label": "HsiaoChen 曉臻 (Nữ - Đài Loan)"},
    {"id": "zh-TW-YunJheNeural", "label": "YunJhe 雲哲 (Nam - Đài Loan)"},
]

STEP_TYPES_META: Dict[str, Dict[str, str]] = {
    "vi": {"label": "Tiếng Việt", "short": "Việt"},
    "zh_normal": {"label": "Trung (Bình thường)", "short": "Trung 1.0x"},
    "zh_slow": {"label": "Trung (Chậm)", "short": "Trung chậm"},
    "zh_slower": {"label": "Trung (Rất chậm)", "short": "Trung rất chậm"},
}

PRESETS: List[Dict[str, Any]] = [
    {
        "id": "standard_6",
        "name": "Học bài mới — 6 bước chuẩn (Mặc định)",
        "description": "Việt ➔ Trung ➔ Trung chậm ➔ Trung rất chậm ➔ Việt ➔ Trung",
        "steps": [
            {"type": "vi", "pause_sec": None},
            {"type": "zh_normal", "pause_sec": None},
            {"type": "zh_slow", "pause_sec": None},
            {"type": "zh_slower", "pause_sec": None},
            {"type": "vi", "pause_sec": None},
            {"type": "zh_normal", "pause_sec": None},
        ],
    },
    {
        "id": "recall_4",
        "name": "Luyện phản xạ nói (Recall — Tự bật tiếng Trung)",
        "description": "Nghe Tiếng Việt ➔ Nghỉ 5s để tự nói tiếng Trung ➔ Nghe đáp án Trung 3 lượt",
        "steps": [
            {"type": "vi", "pause_sec": 5.0},
            {"type": "zh_normal", "pause_sec": None},
            {"type": "zh_slow", "pause_sec": None},
            {"type": "zh_normal", "pause_sec": None},
        ],
    },
    {
        "id": "shadowing_4",
        "name": "Shadowing thuần Trung (Nhại giọng 4 bước)",
        "description": "Chỉ nghe và nhại theo tiếng Trung từ chuẩn đến chậm rồi chốt lại tốc độ chuẩn",
        "steps": [
            {"type": "zh_normal", "pause_sec": None},
            {"type": "zh_slow", "pause_sec": None},
            {"type": "zh_slower", "pause_sec": None},
            {"type": "zh_normal", "pause_sec": None},
        ],
    },
    {
        "id": "quick_3",
        "name": "Ôn tập nhanh (3 bước gọn)",
        "description": "Việt ➔ Trung chậm ➔ Trung bình thường (tiết kiệm 50% thời lượng)",
        "steps": [
            {"type": "vi", "pause_sec": None},
            {"type": "zh_slow", "pause_sec": None},
            {"type": "zh_normal", "pause_sec": None},
        ],
    },
]


def default_steps() -> List[Dict[str, Any]]:
    return [dict(s) for s in PRESETS[0]["steps"]]


@dataclass
class BuildConfig:
    tts_engine: str = "local_gpu"  # "local_gpu" | "edge_online"
    vi_voice: str = "Trúc Ly"
    zh_voice: str = "zf_xiaoxiao"
    zh_voice_2: str = "zm_yunxi"
    zh_voice_mode: str = "single"  # "single" | "alternate_sentence" | "alternate_speed"
    vi_rate: int = 0
    zh_normal_rate: int = 0
    zh_slow_rate: int = -25
    zh_slower_rate: int = -45
    pause_mode: str = "fixed"      # "fixed" | "dynamic"
    step_pause_sec: float = 3.0    # Khoảng nghỉ cố định (hoặc mức nghỉ tối thiểu khi bật dynamic)
    dynamic_multiplier: float = 1.2
    sentence_pause_sec: float = 5.0
    intro_mode: str = "none"       # "none" | "chime" | "voice_vi" | "chime_and_voice" | "voice_zh"
    split_size: int = 0            # 0 = Gộp 1 file; >0 = Số câu tối đa mỗi phần (VD: 20, 25)
    export_lrc: bool = True
    mp4_mode: str = "none"         # "none" | "slides" | "static"
    video_title: str = ""
    steps: List[Dict[str, Any]] = field(default_factory=default_steps)
    concurrency: int = 2


def format_rate(rate_percent: int) -> str:
    sign = "+" if rate_percent >= 0 else ""
    return f"{sign}{int(rate_percent)}%"


def bytes_to_seconds(byte_count: int) -> float:
    return (byte_count * 8.0) / CBR_BITRATE_BPS


def format_lrc_timestamp(seconds: float) -> str:
    total_cs = max(0, round(seconds * 100))
    minutes = total_cs // 6000
    rem_cs = total_cs % 6000
    secs = rem_cs // 100
    cs = rem_cs % 100
    return f"[{minutes:02d}:{secs:02d}.{cs:02d}]"


def make_silence_bytes(duration_sec: float) -> bytes:
    if duration_sec <= 0:
        return b""
    num_frames = round(duration_sec / FRAME_DURATION_SEC)
    return SILENT_MP3_FRAME * max(0, num_frames)


def load_chime_bytes() -> bytes:
    if CHIME_MP3_PATH.exists():
        raw = strip_id3_if_present(CHIME_MP3_PATH.read_bytes())
        if len(raw) >= FRAME_SIZE_BYTES and len(raw) % FRAME_SIZE_BYTES == 0:
            return raw
    return make_silence_bytes(0.25)


def strip_id3_if_present(mp3_bytes: bytes) -> bytes:
    data = memoryview(mp3_bytes)
    pos = 0
    if len(data) >= 10 and data[:3] == b"ID3":
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        pos = 10 + size
    end = len(data)
    if end - pos >= 128 and data[end - 128 : end - 125] == b"TAG":
        end -= 128
    while pos + 2 <= end:
        if data[pos] == 0xFF and (data[pos + 1] & 0xE0) == 0xE0:
            break
        pos += 1
    return bytes(data[pos:end])


def resolve_zh_voice(config: BuildConfig, sentence_index: int, step_type: str) -> str:
    secondary = config.zh_voice_2 or config.zh_voice
    if config.zh_voice_mode == "alternate_sentence":
        return config.zh_voice if (sentence_index % 2 == 1) else secondary
    if config.zh_voice_mode == "alternate_speed":
        return config.zh_voice if step_type == "zh_normal" else secondary
    return config.zh_voice


def is_chinese_voice_id(voice: str) -> bool:
    return voice.startswith(("zh-", "zf_", "zm_"))


def is_vietnamese_voice_id(voice: str) -> bool:
    return not is_chinese_voice_id(voice)


def resolve_step_spec(pair: DialoguePair, step_type: str, config: BuildConfig) -> Tuple[str, str, str]:
    """Trả về (voice, rate_str, text) cho một bước đọc của cặp câu (hỗ trợ cả Local GPU & Online)."""
    is_local = config.tts_engine == "local_gpu"
    vi_base = map_to_local_vi_voice(config.vi_voice) if is_local else config.vi_voice
    zh_primary_raw = resolve_zh_voice(config, pair.index, "zh_normal")
    zh_primary = map_to_local_zh_voice(zh_primary_raw) if is_local else zh_primary_raw

    if step_type == "vi":
        safe_v = pick_safe_voice(vi_base, pair.vi, vi_base, zh_primary)
        return (safe_v, format_rate(config.vi_rate), pair.vi)

    zh_raw = resolve_zh_voice(config, pair.index, step_type)
    zh_v = map_to_local_zh_voice(zh_raw) if is_local else zh_raw
    safe_zh = pick_safe_voice(zh_v, pair.zh, vi_base, zh_v)
    if step_type == "zh_normal":
        return (safe_zh, format_rate(config.zh_normal_rate), pair.zh)
    if step_type == "zh_slow":
        return (safe_zh, format_rate(config.zh_slow_rate), pair.zh)
    if step_type == "zh_slower":
        return (safe_zh, format_rate(config.zh_slower_rate), pair.zh)
    raise ValueError(f"Loại bước đọc không hợp lệ: {step_type}")


def resolve_intro_voice_spec(pair: DialoguePair, config: BuildConfig) -> Optional[Tuple[str, str, str]]:
    is_local = config.tts_engine == "local_gpu"
    if config.intro_mode in ("voice_vi", "chime_and_voice"):
        v_vi = map_to_local_vi_voice(config.vi_voice) if is_local else config.vi_voice
        return (v_vi, format_rate(0), f"Câu {pair.index}")
    if config.intro_mode == "voice_zh":
        zh_raw = resolve_zh_voice(config, pair.index, "zh_normal")
        zh_v = map_to_local_zh_voice(zh_raw) if is_local else zh_raw
        return (zh_v, format_rate(0), f"第{pair.index}句")
    return None


_LATIN_ALNUM_RE = re.compile(r"[A-Za-zÀ-ỹ0-9]")
_SPEAKABLE_RE = re.compile(r"[A-Za-zÀ-ỹ0-9\u4e00-\u9fff]")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\ufeff]")


def sanitize_tts_text(text: str) -> str:
    """Loại bỏ ký tự điều khiển ẩn, zero-width BOM và khoảng trắng thừa gây lỗi TTS."""
    cleaned = _CTRL_CHARS_RE.sub("", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def has_speakable_content(text: str) -> bool:
    return bool(_SPEAKABLE_RE.search(text or ""))


def pick_safe_voice(voice: str, text: str, fallback_vi: str, fallback_zh: str) -> str:
    """Bảo vệ trường hợp văn bản dài bị lệch dòng cho cả giọng Local GPU lẫn Online."""
    has_cjk = contains_cjk(text)
    has_latin = bool(_LATIN_ALNUM_RE.search(text))
    if is_vietnamese_voice_id(voice) and has_cjk and not has_latin:
        return fallback_zh
    if is_chinese_voice_id(voice) and not has_cjk and has_latin:
        return fallback_vi
    return voice


def alternate_backup_voice(voice: str) -> str:
    """Đổi sang giọng dự phòng cùng ngôn ngữ nếu node giọng chính trên server Microsoft gặp sự cố tạm thời."""
    if voice.startswith("vi-"):
        return "vi-VN-NamMinhNeural" if "HoaiMy" in voice else "vi-VN-HoaiMyNeural"
    if voice.startswith("zh-TW"):
        return "zh-TW-YunJheNeural" if "HsiaoChen" in voice else "zh-TW-HsiaoChenNeural"
    return "zh-CN-YunxiNeural" if "Xiaoxiao" in voice else "zh-CN-XiaoxiaoNeural"


def _google_tts_fallback_sync(text: str, is_zh: bool, rate_str: str) -> bytes:
    """Dự phòng tự động sang Google TTS khi IP bị Microsoft Edge TTS tạm chặn (mã 1006)."""
    import io
    import subprocess
    from gtts import gTTS
    import imageio_ffmpeg

    lang = "zh-CN" if is_zh else "vi"
    buf = io.BytesIO()
    gTTS(text=text, lang=lang).write_to_fp(buf)
    raw_mp3 = buf.getvalue()

    speed = rate_str_to_speed(rate_str)
    cmd = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vn",
    ]
    if abs(speed - 1.0) >= 0.04:
        cmd.extend(["-filter:a", f"atempo={max(0.5, min(2.0, speed)):.3f}"])
    cmd.extend(
        [
            "-ar",
            "24000",
            "-ac",
            "1",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "48k",
            "-reservoir",
            "0",
            "-write_xing",
            "0",
            "-id3v2_version",
            "0",
            "-f",
            "mp3",
            "pipe:1",
        ]
    )
    proc = subprocess.run(cmd, input=raw_mp3, capture_output=True, check=True)
    out = bytearray()
    pos = 0
    stdout = proc.stdout
    while pos + FRAME_SIZE_BYTES <= len(stdout):
        if stdout[pos] == 0xFF and (stdout[pos + 1] & 0xFE) == 0xF2:
            out.extend(stdout[pos : pos + FRAME_SIZE_BYTES])
            pos += FRAME_SIZE_BYTES
        else:
            pos += 1
    return bytes(out)


def _save_to_cache_atomic(cache_dir: Path, cache_file: Path, data: bytes) -> None:
    cache_dir.mkdir(parents=True, exist_ok=True)
    tmp_file = cache_dir / f"{cache_file.stem}.{random.randint(1000, 9999)}.tmp"
    tmp_file.write_bytes(data)
    tmp_file.replace(cache_file)


def _local_cache_tag(voice: str, is_zh: bool) -> str:
    """
    Dùng tiền tố cache 'local_zh_v2:' cho Tiếng Trung để tự động làm mới các clip cũ
    chưa có nhịp ngắt hơi dấu phẩy, đồng thời giữ nguyên cache 'local:' của Tiếng Việt.
    """
    return f"local_zh_v2:{voice}" if is_zh else f"local:{voice}"


async def synthesize_single_any_engine(
    text: str,
    voice: str,
    rate_str: str,
    cache_dir: Path,
    tts_engine: str = "local_gpu",
) -> bytes:
    """Dùng cho API Nghe thử (Preview) & phát âm từ vựng ở cả chế độ Local GPU lẫn Online."""
    cleaned_text = sanitize_tts_text(text)
    if not cleaned_text or not has_speakable_content(cleaned_text):
        return make_silence_bytes(0.4)

    use_local = tts_engine == "local_gpu" or not voice.startswith(("vi-", "zh-"))
    if use_local and LOCAL_GPU_MANAGER.get_gpu_status()["available"]:
        is_zh = is_chinese_voice_id(voice) or (contains_cjk(cleaned_text) and not bool(_LATIN_ALNUM_RE.search(cleaned_text)))
        if is_zh:
            cleaned_text = normalize_zh_punctuation(cleaned_text)
        eff_voice = map_to_local_zh_voice(voice) if is_zh else map_to_local_vi_voice(voice)
        cf = get_clip_cache_path(cache_dir, _local_cache_tag(eff_voice, is_zh), rate_str, cleaned_text)
        if cf.exists() and cf.stat().st_size >= FRAME_SIZE_BYTES:
            return cf.read_bytes()
        mp3_bytes = await asyncio.to_thread(
            LOCAL_GPU_MANAGER.synthesize_single_mp3,
            cleaned_text,
            eff_voice,
            rate_str,
            is_zh,
            None,
        )
        _save_to_cache_atomic(cache_dir, cf, mp3_bytes)
        return mp3_bytes

    return await synthesize_clip_with_cache(
        text=cleaned_text,
        voice=voice,
        rate_str=rate_str,
        cache_dir=cache_dir,
    )


def get_clip_cache_path(cache_dir: Path, voice: str, rate_str: str, text: str) -> Path:
    cache_key = hashlib.sha256(f"v1|{voice}|{rate_str}|{text}".encode("utf-8")).hexdigest()
    return cache_dir / f"{cache_key}.mp3"


class _EdgeRateCoordinator:
    """
    Điều phối nhịp gọi (Smart Pacing) và tạm nghỉ toàn cục (Global Cooldown)
    cho các file dài hàng trăm câu để tránh lỗi close code 1006 / rate-limit.
    """

    def __init__(self, base_interval_sec: float = 0.28) -> None:
        self.min_interval = base_interval_sec
        self._pace_lock = asyncio.Lock()
        self._last_dispatch_ts = 0.0
        self._dispatched_count = 0
        self._cooldown_until = 0.0
        self._cooldown_lock = asyncio.Lock()

    async def wait_turn(
        self,
        cancel_event: Optional[asyncio.Event] = None,
        on_wait_msg: Optional[Callable[[str], None]] = None,
    ) -> None:
        # 1. Nếu đang trong thời gian xả hạn mức (Global Cooldown), tất cả worker cùng chờ
        while True:
            if cancel_event and cancel_event.is_set():
                raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")
            remain = self._cooldown_until - time.monotonic()
            if remain <= 0:
                break
            if on_wait_msg:
                on_wait_msg(
                    f"⏳ Máy chủ Microsoft đang giới hạn tốc độ, tự động nghỉ {int(remain) + 1}s rồi chạy tiếp..."
                )
            await asyncio.sleep(min(1.0, remain))

        # 2. Giãn nhịp đều đặn giữa từng lần mở kết nối WebSocket
        async with self._pace_lock:
            if cancel_event and cancel_event.is_set():
                raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")
            # Kiểm tra lại cooldown nếu một worker khác vừa kích hoạt
            remain = self._cooldown_until - time.monotonic()
            if remain > 0:
                await asyncio.sleep(remain)

            now = time.monotonic()
            jitter = random.uniform(0.04, 0.14)
            wait_sec = (self._last_dispatch_ts + self.min_interval + jitter) - now

            # Cứ mỗi 45 lượt tải mới liên tiếp trong bài dài, nghỉ nhẹ 1.6s để tránh bị đánh dấu burst
            if self._dispatched_count > 0 and self._dispatched_count % 45 == 0:
                wait_sec = max(wait_sec, 1.6)

            if wait_sec > 0:
                await asyncio.sleep(wait_sec)

            self._last_dispatch_ts = time.monotonic()
            self._dispatched_count += 1

    async def trigger_cooldown(self, attempt: int) -> float:
        """Kích hoạt tạm nghỉ chung cho toàn bộ hàng đợi và tăng nhẹ độ giãn nhịp."""
        cooldown_schedule = [6.0, 12.0, 20.0, 30.0, 40.0]
        wait_dur = cooldown_schedule[min(attempt - 1, len(cooldown_schedule) - 1)]
        async with self._cooldown_lock:
            target = time.monotonic() + wait_dur
            if target > self._cooldown_until:
                self._cooldown_until = target
            # Tự động nới nhịp gọi thêm một chút cho phần còn lại của bài dài
            self.min_interval = min(0.75, self.min_interval + 0.08)
        return wait_dur


async def synthesize_clip_with_cache(
    text: str,
    voice: str,
    rate_str: str,
    cache_dir: Path,
    connector: Optional[aiohttp.BaseConnector] = None,
    coordinator: Optional[_EdgeRateCoordinator] = None,
    cancel_event: Optional[asyncio.Event] = None,
    on_status_msg: Optional[Callable[[str], None]] = None,
    sentence_idx: int = 0,
    max_retries: int = 6,
) -> bytes:
    cleaned_text = sanitize_tts_text(text)
    if not cleaned_text or not has_speakable_content(cleaned_text):
        # Dòng chỉ có dấu câu / ký tự không phát âm được -> trả về khoảng lặng ngắn an toàn
        return make_silence_bytes(0.4)

    is_zh_online = is_chinese_voice_id(voice)
    if is_zh_online:
        cleaned_text = normalize_zh_punctuation(cleaned_text)

    if not is_zh_online:
        # Giữ tương thích key cache cũ với text gốc cho Tiếng Việt nếu đã tải từ trước
        orig_cache_file = get_clip_cache_path(cache_dir, voice, rate_str, text)
        if orig_cache_file.exists() and orig_cache_file.stat().st_size >= FRAME_SIZE_BYTES:
            return orig_cache_file.read_bytes()

    cache_file = get_clip_cache_path(cache_dir, voice, rate_str, cleaned_text)
    if cache_file.exists() and cache_file.stat().st_size >= FRAME_SIZE_BYTES:
        return cache_file.read_bytes()

    last_err: Optional[Exception] = None
    for attempt in range(1, max_retries + 1):
        if cancel_event and cancel_event.is_set():
            raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")

        if coordinator is not None:
            await coordinator.wait_turn(cancel_event=cancel_event, on_wait_msg=on_status_msg)

        # Ở lần thử cuối (lần 5-6), nếu node giọng chính trên server Microsoft bị lỗi cục bộ,
        # thử chuyển sang giọng dự phòng cùng ngôn ngữ để cứu câu đó không làm gãy cả file dài.
        active_voice = voice if attempt <= 4 else alternate_backup_voice(voice)

        try:
            comm = edge_tts.Communicate(
                text=cleaned_text,
                voice=active_voice,
                rate=rate_str,
                connector=connector if attempt == 1 else None,
                connect_timeout=10,
                receive_timeout=25,
                max_retries=0,  # Để bộ điều phối toàn cục quản lý retry & cooldown đồng bộ
            )
            buf = bytearray()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    buf.extend(chunk["data"])
            cleaned = strip_id3_if_present(bytes(buf))
            if len(cleaned) < FRAME_SIZE_BYTES:
                raise RuntimeError(f"Dữ liệu audio trả về quá ngắn cho câu: {cleaned_text[:30]}")
            cache_dir.mkdir(parents=True, exist_ok=True)
            tmp_file = cache_dir / f"{cache_file.stem}.{random.randint(1000, 9999)}.tmp"
            tmp_file.write_bytes(cleaned)
            tmp_file.replace(cache_file)
            return cleaned
        except asyncio.CancelledError:
            raise
        except aiohttp.ClientResponseError as exc:
            last_err = exc
            if exc.status == 403:
                try:
                    DRM.handle_client_response_error(exc)
                except Exception:
                    pass
            if attempt < max_retries:
                if coordinator is not None and exc.status in (403, 429, 502, 503):
                    await coordinator.trigger_cooldown(attempt)
                else:
                    await asyncio.sleep(1.5 * attempt)
        except (ConnectionClosedBeforeAudio, IncompleteAudio, NoAudioReceived) as exc:
            last_err = exc
            if attempt < max_retries:
                if coordinator is not None:
                    wait_s = await coordinator.trigger_cooldown(attempt)
                    if on_status_msg:
                        on_status_msg(
                            f"⏳ Máy chủ giọng đọc bận (mã 1006 ở câu #{sentence_idx}), tự chờ {int(wait_s)}s rồi thử lại ({attempt}/{max_retries})..."
                        )
                else:
                    await asyncio.sleep(2.5 * attempt)
        except Exception as exc:
            last_err = exc
            if attempt < max_retries:
                await asyncio.sleep(1.5 * attempt)

    preview_txt = cleaned_text[:45] + ("..." if len(cleaned_text) > 45 else "")
    # Dự phòng cuối cùng cho chế độ Online: nếu Microsoft chặn IP (1006), tự chuyển qua Google TTS
    try:
        if on_status_msg:
            on_status_msg(f"🔄 Edge TTS đang chặn IP ở câu #{sentence_idx}, tự chuyển sang Google TTS dự phòng...")
        fallback_bytes = await asyncio.to_thread(
            _google_tts_fallback_sync,
            cleaned_text,
            is_chinese_voice_id(voice),
            rate_str,
        )
        if len(fallback_bytes) >= FRAME_SIZE_BYTES:
            _save_to_cache_atomic(cache_dir, cache_file, fallback_bytes)
            return fallback_bytes
    except Exception:
        pass

    raise RuntimeError(
        f"Lỗi gọi Edge TTS ở câu #{sentence_idx} (\"{preview_txt}\") sau {max_retries} lần thử ({voice}, {rate_str}): {last_err}"
    )


ProgressCallback = Callable[[int, int, int, str], None]


def _assemble_single_part(
    part_pairs: List[DialoguePair],
    config: BuildConfig,
    clip_results: Dict[Tuple[str, str, str], bytes],
    mp3_path: Path,
    lrc_path: Optional[Path],
    title: str,
) -> Dict[str, Any]:
    chime_bytes = load_chime_bytes() if config.intro_mode in ("chime", "chime_and_voice") else b""
    short_gap = make_silence_bytes(0.35)
    after_chime_gap = make_silence_bytes(0.20)
    sentence_silence = make_silence_bytes(config.sentence_pause_sec)
    tail_silence = make_silence_bytes(0.5)

    valid_steps = [s for s in (config.steps or default_steps()) if s.get("type") in STEP_TYPES_META]
    if not valid_steps:
        valid_steps = default_steps()

    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    lrc_lines: List[str] = [
        f"[ti:{title}]",
        "[ar:CN Voice Studio]",
        "[by:CN Voice Studio]",
    ]
    timeline: List[Dict[str, Any]] = []

    with mp3_path.open("wb") as out_f:
        n_pairs = len(part_pairs)
        n_steps = len(valid_steps)

        for pos_idx, pair in enumerate(part_pairs):
            sentence_start_sec = round(bytes_to_seconds(total_bytes), 2)

            # 1. Tín hiệu mở đầu câu (Chuông và/hoặc Giọng đọc số câu)
            has_intro = False
            if config.intro_mode in ("chime", "chime_and_voice") and chime_bytes:
                out_f.write(chime_bytes)
                total_bytes += len(chime_bytes)
                has_intro = True
                if config.intro_mode == "chime_and_voice":
                    out_f.write(after_chime_gap)
                    total_bytes += len(after_chime_gap)

            intro_spec = resolve_intro_voice_spec(pair, config)
            if intro_spec is not None:
                intro_audio = clip_results[intro_spec]
                out_f.write(intro_audio)
                total_bytes += len(intro_audio)
                has_intro = True

            if has_intro:
                lrc_lines.append(
                    f"{format_lrc_timestamp(sentence_start_sec)}"
                    f"Câu {pair.index}: {pair.zh} ({pair.pinyin}) — {pair.vi}"
                )
                timeline.append(
                    {
                        "time_sec": sentence_start_sec,
                        "sentence_index": pair.index,
                        "step_num": 0,
                        "total_steps": n_steps,
                        "step_label": f"Mở đầu Câu {pair.index}",
                        "step_type": "intro",
                        "vi": pair.vi,
                        "zh": pair.zh,
                        "pinyin": pair.pinyin,
                    }
                )
                out_f.write(short_gap)
                total_bytes += len(short_gap)

            # 2. Lần lượt các bước đọc theo kịch bản
            for step_i, step_cfg in enumerate(valid_steps):
                step_type = step_cfg["type"]
                step_start_sec = round(bytes_to_seconds(total_bytes), 2)
                spec = resolve_step_spec(pair, step_type, config)
                seg_bytes = clip_results[spec]
                seg_duration_sec = bytes_to_seconds(len(seg_bytes))

                step_short = STEP_TYPES_META[step_type]["short"]
                if step_type == "vi":
                    lrc_text = f"#{pair.index} ({step_i + 1}/{n_steps} • {step_short}) {pair.vi} | {pair.zh}"
                else:
                    py_part = f" ({pair.pinyin})" if pair.pinyin else ""
                    lrc_text = f"#{pair.index} ({step_i + 1}/{n_steps} • {step_short}) {pair.zh}{py_part} — {pair.vi}"

                lrc_lines.append(f"{format_lrc_timestamp(step_start_sec)}{lrc_text}")
                timeline.append(
                    {
                        "time_sec": step_start_sec,
                        "sentence_index": pair.index,
                        "step_num": step_i + 1,
                        "total_steps": n_steps,
                        "step_label": f"Bước {step_i + 1}/{n_steps} • {step_short}",
                        "step_type": step_type,
                        "vi": pair.vi,
                        "zh": pair.zh,
                        "pinyin": pair.pinyin,
                    }
                )

                out_f.write(seg_bytes)
                total_bytes += len(seg_bytes)

                # Chèn khoảng nghỉ sau bước đọc (trừ bước cuối cùng của câu)
                if step_i < n_steps - 1:
                    custom_p = step_cfg.get("pause_sec")
                    if custom_p is not None and custom_p != "" and float(custom_p) >= 0:
                        pause_dur = float(custom_p)
                    elif config.pause_mode == "dynamic":
                        pause_dur = max(
                            config.step_pause_sec,
                            min(15.0, seg_duration_sec * config.dynamic_multiplier),
                        )
                    else:
                        pause_dur = config.step_pause_sec

                    p_bytes = make_silence_bytes(pause_dur)
                    out_f.write(p_bytes)
                    total_bytes += len(p_bytes)

            # 3. Khoảng nghỉ chuyển câu
            if pos_idx < n_pairs - 1:
                out_f.write(sentence_silence)
                total_bytes += len(sentence_silence)
            else:
                out_f.write(tail_silence)
                total_bytes += len(tail_silence)

    if lrc_path is not None:
        lrc_path.write_text("\n".join(lrc_lines) + "\n", encoding="utf-8")

    return {
        "mp3_path": mp3_path,
        "lrc_path": lrc_path,
        "total_bytes": total_bytes,
        "duration_seconds": round(bytes_to_seconds(total_bytes), 2),
        "sentence_count": len(part_pairs),
        "start_index": part_pairs[0].index,
        "end_index": part_pairs[-1].index,
        "timeline": timeline,
    }


async def build_lesson_bundle(
    pairs: List[DialoguePair],
    config: BuildConfig,
    output_dir: Path,
    base_stem: str,
    cache_dir: Path,
    on_progress: Optional[ProgressCallback] = None,
    cancel_event: Optional[asyncio.Event] = None,
) -> Dict[str, Any]:
    """
    Tổng hợp toàn bộ bài học:
    - Tải song song tất cả đoạn TTS cần thiết (bao gồm cả số thứ tự câu nếu bật)
    - Xuất 1 file MP3 (+ LRC) hoặc tự chia nhiều phần MP3 (+ LRC) theo split_size
    - Đóng gói thêm file .ZIP trọn bộ (MP3 + LRC) tiện tải về điện thoại
    """
    if not pairs:
        raise ValueError("Danh sách câu trống.")

    valid_steps = [s for s in (config.steps or default_steps()) if s.get("type") in STEP_TYPES_META]
    if not valid_steps:
        valid_steps = default_steps()
    config.steps = valid_steps

    # Thu thập toàn bộ các đoạn TTS duy nhất cần gọi
    unique_specs: List[Tuple[str, str, str, int]] = []
    seen_keys = set()

    for pair in pairs:
        intro_spec = resolve_intro_voice_spec(pair, config)
        if intro_spec is not None and intro_spec not in seen_keys:
            seen_keys.add(intro_spec)
            unique_specs.append((intro_spec[0], intro_spec[1], intro_spec[2], pair.index))

        for step_cfg in valid_steps:
            spec = resolve_step_spec(pair, step_cfg["type"], config)
            if spec not in seen_keys:
                seen_keys.add(spec)
                unique_specs.append((spec[0], spec[1], spec[2], pair.index))

    total_clips = len(unique_specs)
    completed_clips = 0
    clip_results: Dict[Tuple[str, str, str], bytes] = {}
    use_local_gpu = config.tts_engine == "local_gpu" and LOCAL_GPU_MANAGER.get_gpu_status()["available"]

    # Bước 1: Quét nhanh bộ nhớ đệm (Cache Pre-Sweep)
    uncached_specs: List[Tuple[str, str, str, int]] = []
    for voice, rate_str, txt, s_idx in unique_specs:
        cleaned_txt = sanitize_tts_text(txt)
        if not cleaned_txt or not has_speakable_content(cleaned_txt):
            clip_results[(voice, rate_str, txt)] = make_silence_bytes(0.4)
            completed_clips += 1
            continue

        is_zh_v = is_chinese_voice_id(voice)
        if is_zh_v:
            cleaned_txt = normalize_zh_punctuation(cleaned_txt)

        cache_voice_tag = _local_cache_tag(voice, is_zh_v) if use_local_gpu else voice
        orig_cf = get_clip_cache_path(cache_dir, cache_voice_tag, rate_str, txt)
        clean_cf = get_clip_cache_path(cache_dir, cache_voice_tag, rate_str, cleaned_txt)
        if not is_zh_v and orig_cf.exists() and orig_cf.stat().st_size >= FRAME_SIZE_BYTES:
            clip_results[(voice, rate_str, txt)] = orig_cf.read_bytes()
            completed_clips += 1
        elif clean_cf.exists() and clean_cf.stat().st_size >= FRAME_SIZE_BYTES:
            clip_results[(voice, rate_str, txt)] = clean_cf.read_bytes()
            completed_clips += 1
        else:
            uncached_specs.append((voice, rate_str, txt, s_idx))

    if completed_clips > 0 and on_progress:
        on_progress(
            completed_clips,
            total_clips,
            pairs[0].index,
            f"Đã nạp sẵn {completed_clips}/{total_clips} đoạn âm thanh từ bộ nhớ đệm...",
        )

    # Bước 2A: Chạy 100% LOCAL OFFLINE trên GPU CUDA (VieNeu-TTS v3 Turbo + Kokoro-82M)
    if uncached_specs and use_local_gpu:
        vi_groups: Dict[Tuple[str, str], List[Tuple[str, int]]] = {}
        zh_items: List[Tuple[str, str, str, int]] = []

        for voice, rate_str, txt, s_idx in uncached_specs:
            if is_chinese_voice_id(voice):
                zh_items.append((voice, rate_str, txt, s_idx))
            else:
                vi_groups.setdefault((voice, rate_str), []).append((txt, s_idx))

        # 1) Tổng hợp Tiếng Việt theo Batch CUDA siêu tốc (16 câu / batch trên RTX 3060)
        BATCH_SZ = 16
        for (v_vi, r_vi), items in vi_groups.items():
            for b_start in range(0, len(items), BATCH_SZ):
                if cancel_event and cancel_event.is_set():
                    raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")
                sub = items[b_start : b_start + BATCH_SZ]
                clean_texts = [sanitize_tts_text(t) for (t, _) in sub]
                first_s_idx = sub[0][1]
                last_s_idx = sub[-1][1]

                if on_progress:
                    on_progress(
                        completed_clips,
                        total_clips,
                        first_s_idx,
                        f"🖥️ [GPU VieNeu-TTS] Đang tạo batch Tiếng Việt câu #{first_s_idx}–#{last_s_idx} ({completed_clips}/{total_clips})...",
                    )

                mp3_list = await asyncio.to_thread(
                    LOCAL_GPU_MANAGER.synthesize_vi_batch_mp3,
                    clean_texts,
                    v_vi,
                    r_vi,
                    (lambda msg: on_progress(completed_clips, total_clips, first_s_idx, msg)) if on_progress else None,
                )

                for (orig_txt, _s_i), clean_t, mp3_b in zip(sub, clean_texts, mp3_list):
                    cf = get_clip_cache_path(cache_dir, f"local:{v_vi}", r_vi, clean_t)
                    _save_to_cache_atomic(cache_dir, cf, mp3_b)
                    clip_results[(v_vi, r_vi, orig_txt)] = mp3_b
                    completed_clips += 1

                if on_progress:
                    on_progress(
                        completed_clips,
                        total_clips,
                        last_s_idx,
                        f"🖥️ [GPU VieNeu-TTS] Đã xong câu #{last_s_idx} ({completed_clips}/{total_clips} đoạn)",
                    )

        # 2) Tổng hợp Tiếng Trung trên GPU bằng Kokoro-82M (có ngắt hơi tự nhiên ở dấu phẩy)
        for v_zh, r_zh, orig_txt, s_idx in zh_items:
            if cancel_event and cancel_event.is_set():
                raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")
            clean_t = normalize_zh_punctuation(sanitize_tts_text(orig_txt))
            if on_progress:
                on_progress(
                    completed_clips,
                    total_clips,
                    s_idx,
                    f"🖥️ [GPU Kokoro] Đang đọc Tiếng Trung câu #{s_idx}/{len(pairs)} ({r_zh}) — {completed_clips}/{total_clips}...",
                )
            mp3_b = await asyncio.to_thread(
                LOCAL_GPU_MANAGER.synthesize_single_mp3,
                clean_t,
                v_zh,
                r_zh,
                True,
                (lambda msg: on_progress(completed_clips, total_clips, s_idx, msg)) if on_progress else None,
            )
            cf = get_clip_cache_path(cache_dir, _local_cache_tag(v_zh, True), r_zh, clean_t)
            _save_to_cache_atomic(cache_dir, cf, mp3_b)
            clip_results[(v_zh, r_zh, orig_txt)] = mp3_b
            completed_clips += 1
            if on_progress:
                on_progress(
                    completed_clips,
                    total_clips,
                    s_idx,
                    f"🖥️ [GPU Kokoro] Đã tạo xong đoạn {completed_clips}/{total_clips} (câu #{s_idx})",
                )

    # Bước 2B: Chế độ Online (Edge TTS + Smart Pacing + Dự phòng Google TTS)
    elif uncached_specs:
        safe_concurrency = max(1, min(config.concurrency, 3))
        base_pace = 0.34 if len(uncached_specs) >= 120 else 0.24
        coordinator = _EdgeRateCoordinator(base_interval_sec=base_pace)
        sem = asyncio.Semaphore(safe_concurrency)

        async def worker(voice: str, rate_str: str, txt: str, sentence_idx: int) -> None:
            nonlocal completed_clips
            async with sem:
                if cancel_event and cancel_event.is_set():
                    raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")

                def report_wait(wait_msg: str) -> None:
                    if on_progress:
                        on_progress(completed_clips, total_clips, sentence_idx, wait_msg)

                audio_bytes = await synthesize_clip_with_cache(
                    text=txt,
                    voice=voice,
                    rate_str=rate_str,
                    cache_dir=cache_dir,
                    connector=None,
                    coordinator=coordinator,
                    cancel_event=cancel_event,
                    on_status_msg=report_wait,
                    sentence_idx=sentence_idx,
                )
                clip_results[(voice, rate_str, txt)] = audio_bytes
                completed_clips += 1
                if on_progress:
                    on_progress(
                        completed_clips,
                        total_clips,
                        sentence_idx,
                        f"☁️ Đang tạo giọng đọc câu #{sentence_idx}/{len(pairs)} ({completed_clips}/{total_clips} đoạn âm thanh)",
                    )

        tasks = [
            asyncio.create_task(worker(v, r, t, s_idx))
            for (v, r, t, s_idx) in uncached_specs
        ]
        try:
            await asyncio.gather(*tasks)
        except Exception:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise

    if cancel_event and cancel_event.is_set():
        raise asyncio.CancelledError("Đã hủy theo yêu cầu người dùng.")

    if on_progress:
        on_progress(total_clips, total_clips, len(pairs), "Đang ghép file MP3, đồng bộ phụ đề LRC và đóng gói...")

    output_dir.mkdir(parents=True, exist_ok=True)

    # Chia nhóm câu nếu người dùng bật split_size
    chunks: List[List[DialoguePair]] = []
    if config.split_size and config.split_size > 0 and len(pairs) > config.split_size:
        for start in range(0, len(pairs), config.split_size):
            chunks.append(pairs[start : start + config.split_size])
    else:
        chunks.append(pairs)

    parts_info: List[Dict[str, Any]] = []
    files_to_zip: List[Path] = []
    is_multi = len(chunks) > 1

    for idx, chunk_pairs in enumerate(chunks, start=1):
        if is_multi:
            s_from = chunk_pairs[0].index
            s_to = chunk_pairs[-1].index
            part_stem = f"{base_stem}_phan_{idx:02d}_cau_{s_from:03d}-{s_to:03d}"
        else:
            part_stem = base_stem

        mp3_path = output_dir / f"{part_stem}.mp3"
        lrc_path = (output_dir / f"{part_stem}.lrc") if config.export_lrc else None

        p_res = _assemble_single_part(
            part_pairs=chunk_pairs,
            config=config,
            clip_results=clip_results,
            mp3_path=mp3_path,
            lrc_path=lrc_path,
            title=part_stem,
        )
        files_to_zip.append(mp3_path)
        if lrc_path and lrc_path.exists():
            files_to_zip.append(lrc_path)

        mp4_path: Optional[Path] = None
        if config.mp4_mode in ("slides", "static"):
            mp4_path = output_dir / f"{part_stem}.mp4"
            base_vtitle = (config.video_title or base_stem).replace("_", " ").strip()
            display_title = f"{base_vtitle} (Phần {idx}/{len(chunks)})" if is_multi else base_vtitle
            await asyncio.to_thread(
                export_mp3_to_youtube_mp4,
                mp3_path,
                mp4_path,
                display_title,
                p_res["duration_seconds"],
                len(chunk_pairs),
                config.mp4_mode,
                p_res["timeline"],
                (lambda msg: on_progress(total_clips, total_clips, len(pairs), msg)) if on_progress else None,
            )
            if mp4_path.exists():
                files_to_zip.append(mp4_path)

        p_res["mp4_path"] = mp4_path
        p_res["mp4_bytes"] = mp4_path.stat().st_size if (mp4_path and mp4_path.exists()) else 0
        parts_info.append(p_res)

    zip_path: Optional[Path] = None
    if len(files_to_zip) >= 2:
        zip_path = output_dir / f"{base_stem}_tron_bo.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for fp in files_to_zip:
                zf.write(fp, arcname=fp.name)

    total_bytes_all = sum(p["total_bytes"] for p in parts_info)
    total_duration_all = round(sum(p["duration_seconds"] for p in parts_info), 2)

    return {
        "parts": parts_info,
        "zip_path": zip_path,
        "total_bytes": total_bytes_all,
        "duration_seconds": total_duration_all,
        "sentence_count": len(pairs),
        "part_count": len(parts_info),
    }
