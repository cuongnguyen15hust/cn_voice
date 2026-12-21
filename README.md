# CN Voice Studio & HanziLet Pro

Bộ công cụ học tiếng Trung **2-trong-1** chạy local trên trình duyệt, kết hợp **Phòng Thu MP3 & Phụ đề `.LRC` luyện phản xạ hội thoại** với **Hệ thống Ôn tập Từ vựng & Ngữ pháp thông minh (1.139+ từ & SRS)**.

---

## 1. Phòng Thu MP3 & Phụ đề LRC (`Voice Studio`)

- **Nhập liệu theo cặp dòng:** Dòng lẻ Tiếng Việt, dòng chẵn Tiếng Trung (dán trực tiếp hoặc nhập file `.txt`), tự động cảnh báo lệch dòng.
- **Tự động sinh Pinyin & Sửa trực tiếp tại chỗ:** Tự gắn Pinyin có dấu thanh điệu và cho phép sửa trực tiếp từng dòng Tiếng Việt / Chữ Hán / Pinyin trên bảng.
- **Kịch bản đọc linh hoạt (Presets & Tùy chỉnh):**
  - *Học bài mới (6 bước chuẩn):* `Việt` ➔ `Trung (1.0x)` ➔ `Trung chậm (-25%)` ➔ `Trung rất chậm (-45%)` ➔ `Việt` ➔ `Trung (1.0x)`
  - *Luyện phản xạ nói (Recall)*, *Shadowing thuần Trung*, *Ôn tập nhanh*, hoặc thêm/xóa/sắp xếp tự do từng bước.
- **Tín hiệu mở đầu câu & Khoảng nghỉ thông minh (Dynamic Pause):** Tùy chọn chuông *"Ting"*, đọc số thứ tự câu (*"Câu 1"* / *"第1句"*), nghỉ cố định hoặc tự giãn thời gian nghỉ theo độ dài câu để đọc nhại theo.
- **Phối đa giọng Nam & Nữ (Microsoft Edge Neural TTS):** Miễn phí, không cần API key, ghép trực tiếp frame MP3 CBR (`24kHz, 48kbps, Mono`) không cần cài FFmpeg.
- **Chia nhỏ file & Màn hình Karaoke `.LRC`:** Gộp 1 file hoặc tự chia `10 / 20 / 25 / 50 câu mỗi phần`, xuất kèm lời `.lrc` đồng bộ từng phần trăm giây và gói `.ZIP`.

---

## 2. Ôn Tập Từ Vựng & Ngữ Pháp (`HanziLet Pro`)

Tích hợp sẵn **1.139 từ vựng & chuyên đề ngữ pháp** (30 Bài giảng giáo trình + 12 Bộ chuyên ngành Vision & Công xưởng) kèm các cải tiến vượt trội:

- **Giọng đọc AI Neural bản xứ có Cache:** Thay thế giọng robot mặc định của trình duyệt bằng giọng AI Neural (`Xiaoxiao`, `Yunxi`...) cho cả phát âm chuẩn lẫn nghe chậm `-35%`.
- **Lặp lại ngắt quãng SRS (Spaced Repetition kiểu Anki) & Chuỗi ngày học (Streak):**
  - Bộ thẻ thông minh **`⏰ Đến hạn ôn hôm nay (SRS)`** và **`🔥 Đang học & Hay nhầm`**.
  - Chấm 4 mức nhớ (`1. Quên 10p`, `2. Hơi khó`, `3. Đã nhớ tốt`, `4. Quá dễ`), lưu tiến độ bền vững cả trên ổ cứng (`projects/vocab_progress.json`) lẫn trình duyệt.
- **7 Chế độ học tập tương tác:**
  1. **🗂️ Thẻ ghi nhớ 3D (Flashcards):** Lật thẻ, lọc thẻ, nghe nhanh/chậm, phím tắt đầy đủ.
  2. **🧠 Học thông minh (Adaptive Learn):** Trắc nghiệm 2 chiều tự chuyển câu mượt + Gõ chữ có đối chiếu sai khác từng ký tự (Character Diff).
  3. **🧩 Ngữ cảnh & Thanh điệu (Cloze & Tone Precision):** Điền từ vào câu ví dụ thực tế & phân biệt chính xác thanh điệu Pinyin dễ nhầm.
  4. **🎧 Nghe viết AI (Neural Dictation):** Nghe giọng AI chuẩn/chậm + gợi ý phân cấp + chấm lỗi từng chữ.
  5. **⚡ Ghép thẻ tính giờ (Speed Match):** Tùy chọn độ khó `6 / 8 / 10 cặp` kèm lưu kỷ lục từng bộ.
  6. **📝 Kiểm tra tổng hợp (Test):** Tự chọn số câu & dạng bài, cho phép ôn lại ngay các câu vừa sai.
  7. **📖 Từ vựng & Ngữ pháp:** Bảng lý thuyết ngữ pháp Markdown chi tiết & xuất CSV chuẩn Anki.
- **🖌️ Trình chiếu nét bút & Tập viết Chữ Hán (Hanzi Stroke Order):** Xem động thứ tự từng nét bút và dùng chuột tập tô trực tiếp trên ô Mễ tự.
- **➕ Tạo / Sửa / Import bộ từ vựng động & Liên thông 2 chiều với Phòng Thu MP3:**
  - Tạo bộ từ mới hoặc import hàng loạt từ file CSV Anki, Excel Tab, `Chữ Hán | Nghĩa`, hoặc cặp dòng Việt–Trung (tự sinh Pinyin).
  - **Từ Vựng ➔ Phòng Thu MP3:** Đẩy bất kỳ bài học nào (kể cả bộ *"Từ hay nhầm"* hoặc *"Đến hạn ôn hôm nay"*) sang Phòng Thu để xuất file `.MP3` + `.LRC` chỉ với 1 cú nhấp.
  - **Phòng Thu MP3 ➔ Từ Vựng:** Chuyển danh sách câu hội thoại thành bộ thẻ Flashcard để luyện gõ & trắc nghiệm ngay lập tức.

---

## Cài đặt & Sử dụng

### Trên Windows (Nhanh nhất)
Nhấp đúp chuột vào file **`run.bat`**, ứng dụng sẽ tự chạy server và mở trình duyệt tại `http://127.0.0.1:8765`.

### Chạy bằng dòng lệnh (Python 3.10+)
```bash
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python app.py
```
