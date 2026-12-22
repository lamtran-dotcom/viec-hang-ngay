# Việc hằng ngày — App ghi task (GitHub Pages + Google Apps Script + Google Sheet)

## Cách app hoạt động

- **Giao diện** (thư mục `docs/`) host trên **GitHub Pages**: là PWA, có icon riêng, mở toàn màn hình, không có dải thông báo của Google.
- **Apps Script** (`Code.gs`) làm **API**: nhận yêu cầu, đọc/ghi Google Sheet, gửi nhắc Telegram.
- **Google Sheet** lưu toàn bộ dữ liệu (sheet `Tasks`, `Notes`).
- API deploy ở chế độ "Bất kỳ ai", nên mọi yêu cầu phải kèm **khoá bí mật**. Khoá lưu trong Script Properties (`API_KEY`) và trên từng máy bạn dùng. Khoá không nằm trong code, nên repo công khai vẫn an toàn.

## Các file

| File | Ở đâu | Vai trò |
|---|---|---|
| `appsscript.json` | Apps Script | Múi giờ, cấu hình web app |
| `Code.gs` | Apps Script (file `Mã.gs`) | API, `setup()`, nhắc Telegram |
| `docs/index.html`, `styles.css`, `app.js` | GitHub Pages | Giao diện |
| `docs/manifest.webmanifest`, `icon-*.png` | GitHub Pages | Cài như app (PWA) |
| `dev/` | Chỉ trên máy | Chạy thử bằng Node (mock Google Sheet) |

## Cài đặt từng bước

### A. Apps Script (API + Sheet)

1. **Tạo Sheet** (<https://sheets.new>), rồi chọn **Tiện ích mở rộng › Apps Script**.
2. **Bật manifest**: **Cài đặt dự án** (bánh răng) › tick **Hiển thị tệp kê khai "appsscript.json"**.
3. Dán nội dung `appsscript.json` và `Code.gs` vào 2 file tương ứng trong editor (file `.gs` tên gì cũng được). Bấm **Lưu**.
4. **Chạy `setup()`**: chọn hàm `setup`, bấm **Chạy**, cấp quyền: **Xem lại quyền** › **Nâng cao** › **Đi tới … (không an toàn)** › **Cho phép**. Cảnh báo "không an toàn" là bình thường, vì script do chính bạn tạo.
5. **Tạo khoá bí mật**: chọn hàm `createApiKey`, bấm **Chạy**. Khoá hiện trong **Nhật ký thực thi**. Copy khoá này, cất cẩn thận, không gửi cho ai.
6. **Deploy**: **Triển khai › Tùy chọn triển khai mới** › loại **Ứng dụng web**:
   - Thực thi bằng tên: **Tôi**.
   - Người có quyền truy cập: **Bất kỳ ai**.
   - Bấm **Triển khai**, copy **URL ứng dụng web** (kết thúc bằng `/exec`). Đây là **link API**.

### B. Giao diện trên GitHub Pages

1. Đẩy repo lên GitHub (repo công khai).
2. Trên GitHub: **Settings › Pages** › Source: **Deploy from a branch** › Branch: `main`, thư mục `/docs` › **Save**. Sau 1–2 phút có link dạng `https://<tên>.github.io/<repo>/`.
3. (Tuỳ chọn) Điền link này vào hằng `APP_URL` trong `Code.gs`, để tin nhắc Telegram có nút "Mở app".

### C. Mở app trên mỗi thiết bị

1. Mở link GitHub Pages.
2. Lần đầu, app hỏi **Link API** (bước A6) và **Khoá bí mật** (bước A5). Nhập vào rồi bấm **Kết nối**. App nhớ trên máy đó.
3. **Thêm vào màn hình chính**:
   - iPhone (Safari): nút Chia sẻ › **Thêm vào MH chính**.
   - Android (Chrome): menu ⋮ › **Thêm vào màn hình chính** / **Cài đặt ứng dụng**.
4. Muốn đổi link hoặc khoá: tab **Lịch** (PC: cột trái, dưới thống kê) › **⚙︎ Kết nối Google Sheet**.

### Khi sửa code về sau

- **Giao diện** (`docs/`): tăng số `?v=` của `styles.css` và `app.js` trong `docs/index.html`, rồi commit và push lên GitHub. Khoảng 1 phút sau Pages cập nhật. GitHub Pages cho trình duyệt cache tới 10 phút, nên nếu app (Dock / màn hình chính) chưa đổi thì bấm Cmd + Shift + R, hoặc đóng hẳn rồi mở lại.
- **`Code.gs`**: dán lại vào Apps Script, rồi **Triển khai › Quản lý tùy chọn triển khai** › bút chì › Phiên bản: **Phiên bản mới** › **Triển khai**. Link API giữ nguyên.
- **Đổi khoá** (khi nghi bị lộ): chạy lại `createApiKey`, rồi nhập khoá mới trên từng máy.

### Lưu ý thực tế

- **Độ trễ**: mỗi lần gọi server mất khoảng 0,5–2 giây; lần mở đầu tiên trong ngày có thể tới 5–10 giây. Giao diện dùng optimistic UI: task hiện ngay, chấm xoay nhỏ = đang lưu, chữ đỏ "chưa lưu · Thử lại" = lỗi. Khi có mạng lại, app tự thử lưu lại. Thao tác chưa lưu được nhớ trên máy, nên đóng app hoặc tải lại trang không mất.
- **Mở nhanh**: app nhớ danh sách hôm nay trên máy để hiện ngay, dòng "đang cập nhật…" nghĩa là đang lấy bản mới từ Sheet.
- **Sửa tay trong Sheet**: được phép, nhưng giữ đúng định dạng `yyyy-MM-dd` cho cột ngày. Nếu Sheets lỡ đổi sang kiểu Date, server vẫn tự đọc lại đúng.
- **Xoá**: "Xoá" trong menu xoá hẳn dòng trong Sheet (có Hoàn tác 5 giây). Muốn bỏ một task mà vẫn giữ lại trong Sheet thì sửa tay cột `status` thành `dropped`.
- **Bảo mật**: ai có cả link API lẫn khoá thì đọc/ghi được task. Không chia sẻ khoá; nếu lộ thì chạy lại `createApiKey`.

## Task tồn

Mỗi lần mở app (hoặc quay lại app từ nền), mọi task **chưa xong** của các ngày trước được **tự dời sang hôm nay**. Khi đó `carried_count` tăng 1, `origin_date` giữ nguyên, và app hiện toast "Đã tự dời n task tồn sang hôm nay".

Trong danh sách hôm nay, task tồn được tô màu theo số ngày tính từ ngày gốc:

- **Vàng**: tồn 1 ngày.
- **Đỏ**: tồn từ 2 ngày trở lên. Đổi mốc này ở hằng `RED_AFTER` trong `docs/app.js`.

Header ghi "Còn n task · m task tồn".

Task tồn **từ 3 ngày** trở lên được ghim riêng thành khối **"📌 Phải làm trước"** ở đầu màn Chat hôm nay. Bong bóng trong khối này căn trái, và task không lặp lại trong danh sách thường. Tick xong thì task rời khối ghim. Đổi mốc này ở hằng `PIN_AFTER` trong `docs/app.js`. Task bạn tự dời sang ngày sau, khi tới ngày đó mà chưa xong, cũng được tính là tồn.

## Nhắc qua Telegram

Mỗi ngày vào **09:00, 14:00, 17:30** (Apps Script có thể lệch ±15 phút), bot Telegram gửi danh sách task hôm nay chưa xong. Trước khi gửi, task tồn được tự dời sang hôm nay. Tin nhắn xếp mục **📌 Phải làm trước** lên đầu, rồi đến task tồn 🟥/🟨, rồi task mới, cuối cùng là link mở app. Hết task thì bot không gửi.

Ví dụ tin nhắn:

```text
⏰ T3, 01/12 — còn 4 task chưa xong

📌 Phải làm trước
🟥 Nộp báo cáo tháng (tồn 4 ngày)

Còn lại
🟨 Gọi lại cho anh Nam (tồn 1 ngày)
• Mua quà sinh nhật
• Review PR

👉 Mở app
```

### Cài đặt (làm 1 lần, sau khi đã dán `Code.gs` mới)

1. **Tạo bot**: trong Telegram, mở **@BotFather**, gửi `/newbot`, đặt tên và username cho bot (username phải kết thúc bằng `bot`). BotFather trả về một **token** dạng `123456789:AA…`.
   - Token là mật khẩu của bot. Không dán token vào code, không gửi cho ai. Nếu lộ, gửi `/revoke` cho BotFather để đổi token.
2. **Lưu token**: trong Apps Script, mở **Project Settings** (bánh răng), kéo xuống **Script Properties**, bấm **Add script property**. Property: `TELEGRAM_TOKEN`, Value: dán token. Bấm **Save script properties**.
3. **Nhắn cho bot**: trong Telegram, mở bot vừa tạo (link `t.me/<username>` do BotFather gửi), bấm **Start**.
4. **Kết nối**: trong Editor, chọn hàm `linkTelegram`, bấm **Run**. Google sẽ hỏi thêm quyền "kết nối dịch vụ bên ngoài" và "chạy khi bạn không dùng": chọn **Allow**. Telegram nhận tin "✅ Đã kết nối…". Làm bước này ngay sau bước 3, vì bot lưu người nhắn **gần nhất** làm người nhận.
5. **Bật nhắc**: chọn hàm `setupReminders`, bấm **Run**. Ở mục **Triggers** (biểu tượng đồng hồ bên trái) sẽ thấy 3 trigger `sendReminder`.
6. **Thử ngay**: chọn hàm `sendReminder`, bấm **Run**. Nếu hôm nay còn task chưa xong, Telegram nhận tin nhắc.

### Tuỳ chỉnh

- **Đổi giờ nhắc**: sửa `REMIND_TIMES` trong `Code.gs`, ví dụ `['08:30', '12:00', '16:00', '21:00']`, lưu file rồi chạy lại `setupReminders`.
- **Tắt nhắc**: chạy `stopReminders`.
- **Đổi mốc vàng/đỏ/ghim**: `RED_AFTER` và `PIN_AFTER` nằm ở cả `Code.gs` (tin nhắn) và `docs/app.js` (giao diện). Sửa cả hai chỗ cho khớp.
- Trigger luôn chạy code mới nhất đã lưu, không cần deploy lại để nhắc nhận thay đổi. Link "Mở app" chỉ có khi đã điền `APP_URL` trong `Code.gs`.

## Cú pháp nhanh

| Gõ | Kết quả |
|---|---|
| `Gọi khách @mai` | ngày mai |
| `@mốt Họp` (hoặc `@mot`) | ngày kia |
| `@t2` … `@t7`, `@cn` | thứ đó gần nhất **sắp tới**. Hôm nay là T3 mà gõ `@t3` thì ra T3 tuần sau |
| `@25/12`, `@5/1/2027` | ngày cụ thể. `dd/mm` đã qua trong năm nay thì hiểu là năm sau |
| không có `@` | ngày đang xem |

Token chỉ được nhận khi đứng **đầu** hoặc **cuối** dòng. Token sai (ví dụ `@abc`) giữ nguyên trong nội dung. Dán nhiều dòng thì mỗi dòng không rỗng thành 1 task.

## Phím tắt PC

`/` focus ô nhập · `←` / `→` đổi ngày · `t` về hôm nay · `Esc` đóng menu · trong hộp Sửa: `Ctrl/Cmd + Enter` để lưu.

## Chạy thử trên máy (tuỳ chọn, cần Node 18+)

```bash
node dev/test.js
```

```bash
node dev/server.js
```

Mở <http://localhost:5178>. Dữ liệu chỉ nằm trong RAM, khoá dev được điền sẵn. Một số tiện ích khi thử:

- `/?now=2026-12-01T21:00:00%2B07:00`: giả lập giờ trình duyệt.
- `/fail/on`, `/fail/off`: giả lập mất mạng.
- `/dump`: xem dữ liệu "sheet".

## Checklist test thủ công

### 1. Chat + tick + lưu Sheet
- [ ] Mở app: thấy skeleton, rồi header "Hôm nay · T?, dd/mm" và "Còn n task".
- [ ] Gõ 1 task, Enter: bong bóng hiện ngay ở dưới cùng, chấm xoay rồi hết. Dòng mới có trong sheet `Tasks` với `date`, `origin_date` = hôm nay, `carried_count` = 0.
- [ ] Shift+Enter xuống dòng, không gửi. Gõ tiếng Việt bằng Telex/VNI: Enter không gửi giữa chừng khi đang ghép chữ.
- [ ] Dán 3 dòng (có 1 dòng trống): tạo đúng 2–3 task, bỏ dòng trống.
- [ ] `Mua quà @mai`: không hiện ở hôm nay, toast "Đã thêm vào ngày dd/mm". Bấm `>` thấy task ở ngày mai.
- [ ] Thử `@mốt`, `@t2`, `@cn`, `@25/12`, `@31/02` (sai, giữ nguyên chữ).
- [ ] Tick checkbox: gạch ngang, mờ dần rồi ẩn. Sheet có `status` = done và `done_at`. Toast "Hoàn tác" 5 giây; bấm Hoàn tác thì task quay lại và Sheet về open.
- [ ] Tick rồi Hoàn tác thật nhanh: Sheet cuối cùng vẫn là open.
- [ ] Nút "Đã xong hôm nay (n)": mở/đóng danh sách đã xong. Bấm checkbox của task đã xong thì mở lại.
- [ ] Bấm `⋯`, nhấn giữ (mobile) hoặc chuột phải (PC): menu Sửa, Sao chép, Dời sang mai, Dời ngày, Xoá.
  - [ ] Sửa: đổi nội dung, Sheet cập nhật.
  - [ ] Dời ngày: chọn "Ngày mai". Task biến mất khỏi hôm nay; sang ngày mai thấy badge "dời từ dd/mm"; Sheet `carried_count` +1, `origin_date` giữ nguyên.
  - [ ] Xoá: dòng mất khỏi Sheet; Hoàn tác thì dòng quay lại.
- [ ] Tắt mạng (chế độ máy bay), gửi task: hiện "chưa lưu · Thử lại" và thanh đỏ trên cùng. Bật mạng lại: tự lưu, hoặc bấm Thử lại. Sheet không bị trùng dòng.
- [ ] Vuốt trái/phải trên danh sách: đổi ngày. Bấm tiêu đề ngày: về hôm nay.
- [ ] Bàn phím mobile mở: ô nhập nằm ngay trên bàn phím, tab bar tạm ẩn.

### 2. Lịch + Thống kê
- [ ] Tab Lịch (mobile): lịch tháng, hôm nay có viền, ngày đang chọn tô màu.
- [ ] Ngày có task open có chấm xanh (ngày đã qua: chấm vàng).
- [ ] `<` / `>` đổi tháng, chấm của tháng mới hiện sau khi tải.
- [ ] Chọn 1 ngày: thấy task open + done của ngày đó và thống kê (đã xong / còn lại / bị dời của ngày và tuần) ngay dưới lịch.
- [ ] Chọn ngày tương lai › "+ Thêm task": chuyển sang Chat ở đúng ngày đó, task thêm vào đúng ngày.

### 3. Task tồn
- [ ] Sửa tay 1 task trong Sheet thành ngày hôm qua và 1 task thành 3 ngày trước (status open), rồi mở lại app:
  - [ ] Toast "Đã tự dời 2 task tồn sang hôm nay".
  - [ ] Cả 2 task nằm trong danh sách hôm nay: task hôm qua màu **vàng** "Tồn 1 ngày · từ dd/mm", task 3 ngày trước màu **đỏ** "Tồn 3 ngày · từ dd/mm".
  - [ ] Sheet: `date` = hôm nay, `carried_count` +1, `origin_date` giữ nguyên.
  - [ ] Header "Còn n task · 2 task tồn".
  - [ ] Task 3 ngày trước nằm trong khối "📌 Phải làm trước" ở đầu màn Chat, căn trái, không lặp lại trong danh sách dưới. Task hôm qua vẫn ở danh sách thường.
- [ ] Tick task trong khối ghim: khối ẩn đi, task vào "Đã xong hôm nay"; Hoàn tác thì task quay lại khối ghim.
- [ ] Nhấn giữ / chuột phải task trong khối ghim: có menu Sửa / Dời ngày / Xoá.
- [ ] Task `done` / `dropped` của ngày cũ không bị dời.
- [ ] Mở lại app lần nữa: không dời lặp, không hiện toast.
- [ ] Tick task tồn: hết màu, vào "Đã xong hôm nay".
- [ ] Dời task thủ công (nhấn giữ › Dời ngày): `carried_count` +1, `origin_date` giữ nguyên.
- [ ] Để app mở qua nửa đêm rồi quay lại: "Hôm nay" chuyển sang ngày mới, task chưa xong hôm qua tự dời sang và có màu vàng.

### 4. Responsive + PC
- [ ] Dưới 768px: 1 cột + tab bar [Chat | Lịch].
- [ ] Từ 768px: 2 cột: Lịch + thống kê | Task + ô nhập.
- [ ] Phím `/`, `←`, `→`, `t` hoạt động; không kích hoạt khi đang gõ trong ô nhập.
- [ ] Chuột phải hiện menu nhỏ ngay tại con trỏ.
- [ ] App luôn nền tối, kể cả khi điện thoại/máy tính để chế độ sáng.
- [ ] Mọi nút trên mobile dễ bấm (vùng bấm ≥ 44px).

### 5. Nhắc qua Telegram
- [ ] Chưa thêm `TELEGRAM_TOKEN` mà chạy `linkTelegram`: báo lỗi "Chưa có TELEGRAM_TOKEN…".
- [ ] Chưa nhắn `/start` cho bot mà chạy `linkTelegram`: báo "Bot chưa nhận tin nhắn nào…".
- [ ] Nhắn `/start`, chạy `linkTelegram`: Telegram nhận "✅ Đã kết nối…". Script Properties có thêm `TELEGRAM_CHAT_ID`.
- [ ] Chạy `setupReminders` 2 lần: mục Triggers vẫn chỉ có 3 trigger `sendReminder`.
- [ ] Có task hôm nay chưa xong và task tồn từ 3 ngày, chạy `sendReminder`: tin nhắn có "📌 Phải làm trước" ở đầu, rồi 🟥/🟨 task tồn, rồi • task mới, cuối là link "👉 Mở app".
- [ ] Task có ký tự `<`, `>`, `&` hiển thị đúng trong tin nhắn.
- [ ] Tick hết task hôm nay, chạy `sendReminder`: không có tin nào gửi đi.
- [ ] Hôm sau, tin lúc 09:00 tới đúng giờ (±15 phút) và task tồn hôm qua đã tự dời sang hôm nay.
- [ ] Chạy `stopReminders`: mục Triggers trống, không còn tin nhắc.
