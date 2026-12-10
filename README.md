# 📡 Dev Tech Radar

**Dev Tech Radar** là công cụ tự động tổng hợp tin tức, repo và nghiên cứu công nghệ mới nhất dành cho developer mỗi ngày, tóm tắt thông minh bằng tiếng Việt qua **Gemini API** (`@google/genai`) và gửi bản tin định kỳ về **Telegram** vào **07:00 sáng (giờ Việt Nam)** qua **GitHub Actions** hoàn toàn miễn phí.

---

## ✨ Tính năng chính

1. **Thu thập đa nguồn đầu nguồn (miễn phí, không cần trả phí API):**
   - 🐙 **GitHub Trending (Search API):** Top 4 repository mới tạo trong 7 ngày gần nhất có tốc độ tăng sao nhanh nhất thuộc chủ đề **AI, Web Dev, DevTools**.
   - 🏛️ **Blog Công nghệ & AI Chính chủ (RSS/Atom):** Top 4 bài công bố mới nhất từ **Google Developers, Google AI, OpenAI, GitHub Changelog, Vercel** (giúp bắt kịp các đợt ra mắt công cụ/skill mới như `DESIGN.md`, `ADK`, `MCP`...).
   - 🟧 **Hacker News API:** Top 4 bài viết nổi bật trong 24h với điểm số **> 150** (tự động fallback sang Firebase HN API nếu Algolia gặp sự cố).
   - 🤗 **Hugging Face Daily Papers:** Top 3 bài báo / model AI nổi bật nhất theo lượt upvote trong ngày.
   - 👽 **Reddit (`r/LocalLLaMA` & `r/programming`):** Top 2 bài viết nổi bật mỗi subreddit (ưu tiên JSON API và tự fallback sang Atom RSS).
2. **Chống trùng lặp (`sent_history.json`):** Tự động chuẩn hóa URL (bỏ tham số `utm_*`, dấu `/` cuối) và lưu lịch sử ngay trong repository để không bao giờ gửi lại tin cũ.
3. **Tóm tắt chuẩn Dev bằng tiếng Việt (Gemini API):** Chia theo từng nguồn, mỗi tin gồm đúng 3 phần: Tên/Tiêu đề kèm link gốc, *Nó là gì?*, *Tại sao hot / Ứng dụng cho dev?*.
4. **An toàn với Telegram HTML & Tự động chia tin nhắn:** Escape đầy đủ ký tự đặc biệt (`&`, `<`, `>`, `"`) và tự động tách thông minh thành nhiều phần khi bản tin vượt quá giới hạn `4096` ký tự.
5. **Chịu lỗi độc lập (`try/catch` từng nguồn):** Nếu một nguồn bị nghẽn mạng hoặc chặn tạm thời, các nguồn còn lại vẫn hoạt động bình thường.

---

## 🗂️ Cấu trúc thư mục

```text
dev-tech-radar/
├── .github/
│   └── workflows/
│       └── daily-radar.yml       # GitHub Actions chạy 7:00 AM VN + auto-commit history
├── src/
│   ├── config.ts                 # Đọc biến môi trường & cờ --dry-run
│   ├── index.ts                  # Luồng điều phối chính
│   ├── types.ts                  # Kiểu dữ liệu & interface mở rộng nguồn tin
│   ├── notifiers/
│   │   └── telegram.ts           # Escape HTML, chia chunk <= 4096 ký tự & gửi Telegram
│   ├── sources/
│   │   ├── index.ts              # Registry nguồn tin & xử lý lỗi cô lập từng nguồn
│   │   ├── github.ts             # GitHub Search API (AI / Web Dev / DevTools)
│   │   ├── official-blogs.ts     # RSS/Atom chính chủ (Google, OpenAI, GitHub, Vercel)
│   │   ├── hackernews.ts         # HN Algolia + Firebase fallback
│   │   ├── huggingface.ts        # Hugging Face Daily Papers & Trending Models
│   │   └── reddit.ts             # Reddit JSON + Atom RSS fallback
│   ├── storage/
│   │   └── history.ts            # Chuẩn hóa URL & đọc/ghi sent_history.json
│   ├── summarizer/
│   │   └── gemini.ts             # Gọi @google/genai trả về JSON có cấu trúc tiếng Việt
│   └── utils/
│       ├── http.ts               # Fetch timeout & retry có kiểm soát
│       └── logger.ts             # Log chuẩn hóa theo timestamp
├── tests/
│   └── radar.test.ts             # Unit test (Vitest)
├── .env.example                  # Mẫu biến môi trường
├── .gitignore
├── package.json
├── sent_history.json             # Danh sách URL đã gửi (được commit tự động)
├── tsconfig.json
└── README.md
```

---

## 🚀 Hướng dẫn cài đặt từng bước

### Bước 1: Lấy `GEMINI_API_KEY` (Miễn phí)

1. Truy cập [Google AI Studio](https://aistudio.google.com/apikey) và đăng nhập bằng tài khoản Google.
2. Nhấn **Create API key** → chọn project (hoặc tạo mới) → copy chuỗi API key.

---

### Bước 2: Tạo Telegram Bot & lấy `TELEGRAM_BOT_TOKEN`

1. Mở Telegram, tìm kiếm tài khoản chính chủ **`@BotFather`** (có dấu tích xanh).
2. Nhắn lệnh `/newbot`.
3. Nhập **tên hiển thị** cho bot (ví dụ: `Dev Tech Radar`).
4. Nhập **username** cho bot, bắt buộc kết thúc bằng `bot` (ví dụ: `my_dev_tech_radar_bot`).
5. `@BotFather` sẽ gửi lại một đoạn **HTTP API Token** dạng `1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx`. Đây chính là `TELEGRAM_BOT_TOKEN`.

> ⚠️ **Quan trọng:** Sau khi tạo xong bot, hãy bấm vào link bot (ví dụ `t.me/my_dev_tech_radar_bot`) và nhấn nút **Start** (`/start`) ít nhất 1 lần! Nếu chưa bấm `/start`, bot sẽ không có quyền nhắn tin cho bạn.

---

### Bước 3: Lấy `TELEGRAM_CHAT_ID`

#### Cách A: Gửi về chat cá nhân của bạn
1. Nhắn tin `/start` (hoặc bất kỳ tin nào) cho con bot bạn vừa tạo.
2. Mở trình duyệt và truy cập đường dẫn sau (thay `<BOT_TOKEN>` bằng token vừa lấy ở Bước 2):
   ```text
   https://api.telegram.org/bot<BOT_TOKEN>/getUpdates
   ```
3. Tìm trường `"chat":{"id": 123456789, ...}` trong kết quả JSON trả về. Số `123456789` chính là `TELEGRAM_CHAT_ID` của bạn.
   *(Mẹo nhanh: bạn cũng có thể nhắn `/start` cho bot `@userinfobot` để xem User ID cá nhân).*

#### Cách B: Gửi vào Nhóm (Group) hoặc Channel
1. Thêm con bot vừa tạo vào Group (hoặc thêm làm **Administrator** có quyền đăng bài nếu là Channel).
2. Nhắn 1 tin nhắn bất kỳ trong Group/Channel đó (hoặc tag `@ten_bot`).
3. Mở lại URL `https://api.telegram.org/bot<BOT_TOKEN>/getUpdates` và tìm `"chat":{"id": -100xxxxxxxxxx}`. Lưu ý giữ nguyên cả dấu trừ `-` (ví dụ `-1001234567890`).
4. *(Tùy chọn)* Nếu Group có bật chế độ **Topics**, lấy thêm `message_thread_id` từ URL của topic đó và điền vào `TELEGRAM_THREAD_ID`.

---

### Bước 4: Chạy thử trên máy Local

Yêu cầu: **Node.js >= 22**.

1. Cài đặt dependencies:
   ```bash
   npm install
   ```
2. Tạo file `.env` từ file mẫu và điền thông tin:
   ```bash
   cp .env.example .env
   ```
   *(Trên Windows PowerShell: `Copy-Item .env.example .env`)*

   Mở `.env` và điền các giá trị:
   ```env
   GEMINI_API_KEY=AIzaSy...
   TELEGRAM_BOT_TOKEN=1234567890:AAH...
   TELEGRAM_CHAT_ID=123456789
   ```
3. Chạy kiểm tra code & unit test:
   ```bash
   npm run typecheck
   npm test
   ```
4. Chạy thử chế độ **Dry-Run** (thu thập tin thật, in bản tin preview ra terminal, **không** gửi Telegram và **không** ghi vào `sent_history.json`):
   ```bash
   npm run dry-run
   ```
5. Chạy thật trên máy local (gửi về Telegram và cập nhật `sent_history.json`):
   ```bash
   npm start
   ```

---

### Bước 5: Thiết lập GitHub Actions & GitHub Secrets

1. Đẩy mã nguồn dự án lên GitHub repository của bạn (nên đặt repository ở chế độ Public hoặc Private đều được).
2. Trên GitHub repo, vào **Settings** → **Secrets and variables** → **Actions** → nhấn **New repository secret** và thêm lần lượt 3 secrets:
   - `GEMINI_API_KEY`
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   *(Nếu có dùng Telegram Topic thì thêm `TELEGRAM_THREAD_ID`).*
3. **Cấp quyền ghi repo cho GitHub Actions** (để workflow tự commit file `sent_history.json`):
   - Vào **Settings** → **Actions** → **General**.
   - Kéo xuống mục **Workflow permissions**.
   - Chọn **Read and write permissions** → nhấn **Save**.
4. **Chạy thử ngay không cần chờ đến 7:00 sáng:**
   - Vào tab **Actions** trên GitHub → chọn workflow **Daily Dev Tech Radar** → nhấn **Run workflow**.
   - Bạn có thể tích chọn `dry_run` để test trước hoặc để `false` để gửi tin thật về Telegram và xem commit `sent_history.json` tự động.

---

## 🧩 Mở rộng thêm nguồn tin mới

Kiến trúc nguồn tin nằm gọn trong `src/sources/`. Để thêm một nguồn mới (ví dụ **Dev.to** hoặc **Lobste.rs**):

1. Tạo file mới, ví dụ `src/sources/devto.ts`, export một object thỏa mãn interface `NewsSource` trong `src/types.ts`:
   ```ts
   import type { NewsSource } from '../types.js';

   export const devToSource: NewsSource = {
     id: 'devto',
     label: 'Dev.to nổi bật',
     emoji: '📝',
     maxItems: 3,
     async fetchCandidates() {
       // Fetch API miễn phí và trả về danh sách NewsItemCandidate[]
       return [];
     },
   };
   ```
2. Đăng ký thêm `devToSource` vào mảng `ALL_SOURCES` trong `src/sources/index.ts`. Toàn bộ pipeline chống trùng lặp, tóm tắt Gemini và gửi Telegram sẽ tự động hoạt động cho nguồn mới.
