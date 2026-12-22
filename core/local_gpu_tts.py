import os
from pathlib import Path
import subprocess
import threading
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np

# Cấu hình sẵn đường dẫn eSpeak NG đi kèm gói espeakng_loader (nếu cài) trước khi nạp Kokoro/Phonemizer
try:
    import espeakng_loader

    _lib_path = str(espeakng_loader.get_library_path())
    _data_path = str(espeakng_loader.get_data_path())
    os.environ.setdefault("PHONEMIZER_ESPEAK_LIBRARY", _lib_path)
    os.environ.setdefault("PHONEMIZER_ESPEAK_PATH", _data_path)
    os.environ.setdefault("ESPEAK_DATA_PATH", _data_path)
except Exception:
    pass

FRAME_SIZE_BYTES = 144

LOCAL_VI_VOICES = [
    {"id": "Trúc Ly", "label": "⭐ Trúc Ly (Nữ · Bắc · Tự nhiên - Local GPU)"},
    {"id": "Mai Anh", "label": "⭐ Mai Anh (Nữ · Bắc · Tin tức rõ chữ - Local GPU)"},
    {"id": "Hải Đăng", "label": "⭐ Hải Đăng (Nam · Bắc · Tự nhiên - Local GPU)"},
    {"id": "Thiện Minh", "label": "⭐ Thiện Minh (Nam · Bắc · Kể chuyện trầm ấm - Local GPU)"},
    {"id": "Ngọc Huyền", "label": "⭐ Ngọc Huyền (Nữ · Bắc · Tự nhiên - Local GPU)"},
    {"id": "Thùy Dung", "label": "⭐ Thùy Dung (Nữ · Nam · Tin tức - Local GPU)"},
    {"id": "Quang Sơn", "label": "⭐ Quang Sơn (Nam · Trung · Tự nhiên - Local GPU)"},
    {"id": "Ngọc Trân", "label": "⭐ Ngọc Trân (Nữ · Trung · Tự nhiên - Local GPU)"},
    {"id": "Phạm Tuyên", "label": "Phạm Tuyên (Nam · Bắc · Tự nhiên - Local GPU)"},
    {"id": "Ngọc Linh", "label": "Ngọc Linh (Nữ · Bắc · Kể chuyện - Local GPU)"},
    {"id": "Thái Sơn", "label": "Thái Sơn (Nam · Nam · Kể chuyện - Local GPU)"},
    {"id": "Mỹ Duyên", "label": "Mỹ Duyên (Nữ · Nam · Đọc truyện - Local GPU)"},
]

LOCAL_ZH_VOICES = [
    {"id": "zf_xiaoxiao", "label": "Xiaoxiao 晓晓 (Nữ · Chuẩn tự nhiên - Local GPU)"},
    {"id": "zf_xiaoyi", "label": "Xiaoyi 晓伊 (Nữ · Nhẹ nhàng, rõ âm - Local GPU)"},
    {"id": "zf_xiaobei", "label": "Xiaobei 小北 (Nữ · Trong trẻo - Local GPU)"},
    {"id": "zf_xiaoni", "label": "Xiaoni 小妮 (Nữ · Ấm áp - Local GPU)"},
    {"id": "zm_yunxi", "label": "Yunxi 云希 (Nam · Trẻ trung, phát âm rõ - Local GPU)"},
    {"id": "zm_yunjian", "label": "Yunjian 云健 (Nam · Trầm, dứt khoát - Local GPU)"},
    {"id": "zm_yunyang", "label": "Yunyang 云扬 (Nam · Phát thanh viên - Local GPU)"},
    {"id": "zm_yunxia", "label": "Yunxia 云夏 (Nam · Trẻ trung - Local GPU)"},
]

_EDGE_TO_LOCAL_VI = {
    "vi-VN-HoaiMyNeural": "Trúc Ly",
    "vi-VN-NamMinhNeural": "Hải Đăng",
}

_EDGE_TO_LOCAL_ZH = {
    "zh-CN-XiaoxiaoNeural": "zf_xiaoxiao",
    "zh-CN-XiaoyiNeural": "zf_xiaoyi",
    "zh-CN-YunxiNeural": "zm_yunxi",
    "zh-CN-YunjianNeural": "zm_yunjian",
    "zh-TW-HsiaoChenNeural": "zf_xiaoni",
    "zh-TW-YunJheNeural": "zm_yunyang",
}


def map_to_local_vi_voice(voice_id: str) -> str:
    if voice_id in _EDGE_TO_LOCAL_VI:
        return _EDGE_TO_LOCAL_VI[voice_id]
    valid_ids = {v["id"] for v in LOCAL_VI_VOICES}
    if voice_id in valid_ids:
        return voice_id
    return "Trúc Ly"


def map_to_local_zh_voice(voice_id: str) -> str:
    if voice_id in _EDGE_TO_LOCAL_ZH:
        return _EDGE_TO_LOCAL_ZH[voice_id]
    if voice_id.startswith(("zf_", "zm_")):
        return voice_id
    return "zf_xiaoxiao"


def rate_str_to_speed(rate_str: str) -> float:
    """Chuyển '+0%', '-25%', '-45%' sang hệ số tốc độ 1.0, 0.75, 0.55."""
    try:
        pct = int(str(rate_str).replace("%", "").replace("+", "").strip())
    except ValueError:
        pct = 0
    return max(0.42, min(1.75, 1.0 + (pct / 100.0)))


def _get_ffmpeg_exe() -> str:
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def pcm_to_cbr_mp3_bytes(audio: np.ndarray, sample_rate: int, atempo: float = 1.0) -> bytes:
    """
    Mã hóa mảng âm thanh float32 trực tiếp qua bộ nhớ (pipe) thành luồng frame
    MPEG-2 Layer III CBR 24kHz 48kbps Mono (144 bytes/frame, không ID3, không Xing).
    """
    arr = np.asarray(audio, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=-1)
    arr = np.clip(arr, -1.0, 1.0)

    cmd = [
        _get_ffmpeg_exe(),
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "f32le",
        "-ar",
        str(sample_rate),
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-vn",
    ]
    if abs(atempo - 1.0) >= 0.04:
        # FFmpeg atempo hỗ trợ khoảng [0.5, 2.0]
        safe_tempo = max(0.5, min(2.0, float(atempo)))
        cmd.extend(["-filter:a", f"atempo={safe_tempo:.3f}"])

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

    proc = subprocess.run(cmd, input=arr.tobytes(), capture_output=True, check=True)
    raw = proc.stdout

    # Chỉ trích các frame 144-byte chuẩn 0xFF 0xF3 0x64 0xC4
    frames = bytearray()
    pos = 0
    while pos + FRAME_SIZE_BYTES <= len(raw):
        if raw[pos] == 0xFF and (raw[pos + 1] & 0xFE) == 0xF2:
            frames.extend(raw[pos : pos + FRAME_SIZE_BYTES])
            pos += FRAME_SIZE_BYTES
        else:
            pos += 1
    return bytes(frames)


class LocalGpuTtsManager:
    """
    Quản lý nạp và giữ ấm 2 mô hình TTS Local trên GPU CUDA:
      - Tiếng Việt: VieNeu-TTS v3 Turbo (48 kHz, hỗ trợ batching tốc độ cao)
      - Tiếng Trung: Kokoro-82M Mandarin (24 kHz, hỗ trợ chỉnh speed trực tiếp)
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._vieneu = None
        self._kokoro_zh = None

    def get_gpu_status(self) -> Dict[str, object]:
        try:
            import torch

            cuda_ok = torch.cuda.is_available()
            gpu_name = torch.cuda.get_device_name(0) if cuda_ok else None
            vram_gb = (
                round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 1)
                if cuda_ok
                else 0
            )
        except Exception:
            cuda_ok = False
            gpu_name = None
            vram_gb = 0

        has_vieneu = False
        has_kokoro = False
        try:
            import vieneu as _vn  # noqa: F401

            has_vieneu = True
        except Exception:
            pass
        try:
            import kokoro as _kk  # noqa: F401

            has_kokoro = True
        except Exception:
            pass

        return {
            "available": bool(has_vieneu and has_kokoro),
            "cuda": cuda_ok,
            "gpu_name": gpu_name or "CPU",
            "vram_gb": vram_gb,
            "vieneu_loaded": self._vieneu is not None,
            "kokoro_loaded": self._kokoro_zh is not None,
        }

    def _ensure_vieneu(self, on_status: Optional[Callable[[str], None]] = None):
        if self._vieneu is not None:
            return self._vieneu
        with self._lock:
            if self._vieneu is None:
                if on_status:
                    on_status("🚀 Đang nạp mô hình Tiếng Việt VieNeu-TTS v3 Turbo lên GPU (lần đầu mất vài giây)...")
                from vieneu import Vieneu

                self._vieneu = Vieneu(mode="v3turbo")
        return self._vieneu

    def _ensure_kokoro_zh(self, on_status: Optional[Callable[[str], None]] = None):
        if self._kokoro_zh is not None:
            return self._kokoro_zh
        with self._lock:
            if self._kokoro_zh is None:
                if on_status:
                    on_status("🚀 Đang nạp mô hình Tiếng Trung Kokoro-82M lên GPU...")
                import torch
                from kokoro import KPipeline

                dev = "cuda" if torch.cuda.is_available() else "cpu"
                self._kokoro_zh = KPipeline(lang_code="z", repo_id="hexgrad/Kokoro-82M", device=dev)
        return self._kokoro_zh

    def synthesize_single_mp3(
        self,
        text: str,
        voice: str,
        rate_str: str,
        is_chinese: bool,
        on_status: Optional[Callable[[str], None]] = None,
    ) -> bytes:
        speed = rate_str_to_speed(rate_str)
        if not is_chinese:
            vn_engine = self._ensure_vieneu(on_status)
            vn_voice = map_to_local_vi_voice(voice)
            with self._lock:
                wav = vn_engine.infer(text, voice=vn_voice, apply_watermark=False)
            return pcm_to_cbr_mp3_bytes(wav, sample_rate=48000, atempo=speed)

        zh_pipe = self._ensure_kokoro_zh(on_status)
        zh_voice = map_to_local_zh_voice(voice)
        chunks: List[np.ndarray] = []
        with self._lock:
            for _gs, _ps, audio in zh_pipe(text, voice=zh_voice, speed=speed):
                if audio is not None and len(audio) > 0:
                    chunks.append(np.asarray(audio, dtype=np.float32))
        if not chunks:
            raise RuntimeError(f"Kokoro không sinh được âm thanh cho câu: {text[:40]}")
        full_wav = np.concatenate(chunks) if len(chunks) > 1 else chunks[0]
        return pcm_to_cbr_mp3_bytes(full_wav, sample_rate=24000, atempo=1.0)

    def synthesize_vi_batch_mp3(
        self,
        texts: List[str],
        voice: str,
        rate_str: str,
        on_status: Optional[Callable[[str], None]] = None,
    ) -> List[bytes]:
        """Tận dụng infer_batch() trên GPU CUDA để đọc hàng chục câu Tiếng Việt cùng lúc."""
        vn_engine = self._ensure_vieneu(on_status)
        vn_voice = map_to_local_vi_voice(voice)
        speed = rate_str_to_speed(rate_str)

        with self._lock:
            if hasattr(vn_engine, "infer_batch") and len(texts) > 1:
                wavs = vn_engine.infer_batch(texts, voice=vn_voice, apply_watermark=False, batch_size=16)
            else:
                wavs = [vn_engine.infer(t, voice=vn_voice, apply_watermark=False) for t in texts]

        return [pcm_to_cbr_mp3_bytes(w, sample_rate=48000, atempo=speed) for w in wavs]


LOCAL_GPU_MANAGER = LocalGpuTtsManager()
