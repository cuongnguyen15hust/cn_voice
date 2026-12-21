# CN Voice Studio

Ứng dụng Web chạy local giúp tạo file **MP3 + Phụ đề đồng bộ `.LRC` (Chữ Hán • Pinyin • Nghĩa Tiếng Việt)** để luyện nghe phản xạ hội thoại Tiếng Việt – Tiếng Trung (tối ưu cho bộ 100+ câu hội thoại).

## Tính năng chính

- **Nhập liệu nhanh theo cặp dòng:** Dòng lẻ là Tiếng Việt, dòng chẵn là Tiếng Trung (hỗ trợ dán trực tiếp hoặc tải file `.txt`), tự động kiểm tra lệch dòng.
- **Tự động sinh Pinyin & Sửa trực tiếp tại chỗ:** Tự gắn phiên âm Pinyin có dấu thanh điệu và cho phép bấm sửa trực tiếp từng ô Tiếng Việt / Chữ Hán / Pinyin ngay trên bảng.
- **Bộ kịch bản đọc linh hoạt (Presets & Tùy chỉnh):**
  - *Học bài mới (6 bước chuẩn):* `Việt` ➔ `Trung (1.0x)` ➔ `Trung chậm (-25%)` ➔ `Trung rất chậm (-45%)` ➔ `Việt` ➔ `Trung (1.0x)`
  - *Luyện phản xạ nói (Recall):* Nghe Tiếng Việt ➔ Nghỉ 5s tự bật tiếng Trung ➔ Nghe đáp án Tiếng Trung
  - *Shadowing thuần Trung* & *Ôn tập nhanh*, hoặc tự thêm/xóa/đổi thứ tự các bước.
- **Tín hiệu mở đầu câu khi nghe tắt màn hình:** Tùy chọn chuông nhẹ *"Ting"*, giọng đọc số câu (*"Câu 1"*, *"Câu 2"*... / *"第1句"*), hoặc kết hợp cả hai.
- **Khoảng nghỉ thông minh (Dynamic Pause):** Nghỉ cố định (VD: `3s` giữa các bước, `5s` chuyển câu) hoặc tự giãn thời gian nghỉ theo hệ số độ dài câu để kịp đọc nhại lại (Shadowing).
- **Phối đa giọng Nam & Nữ (Microsoft Edge Neural TTS):** Miễn phí, không cần API key, hỗ trợ đổi giọng Nam/Nữ xen kẽ theo từng câu hoặc theo tốc độ đọc.
- **Không cần cài đặt FFmpeg:** Ghép trực tiếp frame MP3 CBR (`24kHz, 48kbps, Mono`) kèm lưu cache âm thanh thông minh trên ổ đĩa.
- **Chia nhỏ file & Xuất `.LRC` + `.ZIP`:** Gộp 1 file duy nhất hoặc tự chia `10 / 20 / 25 / 50 câu mỗi phần`, xuất kèm lời `.lrc` và trình phát Karaoke đồng bộ trực tiếp trên giao diện web.

## Cài đặt & Sử dụng

### Cách 1: Trên Windows (Nhanh nhất)
Nhấp đúp chuột vào file **`run.bat`**. Script sẽ tự động tạo môi trường ảo `.venv`, cài đặt thư viện và mở trình duyệt tại `http://127.0.0.1:8765`.

### Cách 2: Chạy bằng dòng lệnh
Yêu cầu **Python 3.10+**:

```bash
python -m venv .venv
# Windows:
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python app.py
```

Sau đó mở trình duyệt truy cập: `http://127.0.0.1:8765`

## Cấu trúc thư mục

- `app.py` — Async Web Server (`aiohttp`) & REST API quản lý tiến trình, phụ đề LRC, lưu bài học.
- `core/parser.py` — Bộ phân tích cặp câu Việt – Trung & sinh phiên âm Pinyin.
- `core/mp3_builder.py` — Bộ tổng hợp giọng đọc song song, cache đĩa, ghép frame MP3 CBR, chia phần & đóng gói `.LRC` / `.ZIP`.
- `assets/chime_sentence.mp3` — Âm báo chuyển câu chuẩn CBR `24kHz 48kbps Mono`.
- `static/` — Giao diện Web (`index.html`, `style.css`, `app.js`).
