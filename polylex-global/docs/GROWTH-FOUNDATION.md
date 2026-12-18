# Nền móng tăng trưởng và kiếm tiền (nhánh `feat/growth-foundation`)

Tài liệu này mô tả những gì nhánh này thêm vào, việc **bắt buộc** phải làm trước khi deploy, và các bước nên làm tiếp.

## 1. Việc bắt buộc trước khi merge và deploy

1. **Đổi JWT secret trên production ngay.** Hai giá trị `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` từng nằm trong `.env.deploy.example` và vẫn còn trong lịch sử git. File `.env` local cũng đang dùng đúng hai giá trị này. Ai có quyền đọc repo đều tự ký được token và đăng nhập vào bất kỳ tài khoản nào.
   ```bash
   openssl rand -base64 48   # chạy 2 lần, mỗi secret một giá trị khác nhau
   ```
   Đổi xong thì mọi người dùng phải đăng nhập lại một lần. Backend in dòng `[Security] ...` lúc khởi động nếu vẫn còn dùng secret mẫu hoặc secret đã lộ.
2. **Chạy migration** `20261218000000_add_billing_and_usage`. Migration chỉ thêm cột và bảng, không đụng dữ liệu cũ:
   ```bash
   npm run migrate:deploy --workspace=apps/backend
   ```
3. Nhánh này **chưa được push**. Push lên `main` sẽ tự deploy qua GitHub Actions.

## 2. Những gì đã thêm

### Bảo mật và chi phí
- Rate limit toàn cục 120 request/phút/IP. Đăng nhập 10/phút, đăng ký 5/phút, phiên khách `/auth/demo` 5/giờ (mỗi lần gọi tạo một user).
- Thêm header bảo mật bằng `helmet`. `trust proxy` chỉ tin các hop nội bộ (nginx), để client không giả được IP.
- Swagger tắt khi `NODE_ENV=production`, trừ khi đặt `SWAGGER_ENABLED=true`.
- Sửa lỗi lệch một khi đếm: giới hạn tạo lộ trình cho phép 4 trong khi thông báo nói 3.
- Sửa lỗi có sẵn: trang Phân tích từ báo lỗi 400 khi thiếu `cefrLevel` / `partOfSpeech`.

### Gói Free/Pro và hạn mức theo ngày (backend)
- `users.plan` (FREE/PRO), `plan_expires_at`, `plan_source`. Bảng `usage_counters` đếm lượt dùng theo ngày, tính theo múi giờ của người dùng.
- Hạn mức nằm trong `apps/backend/src/modules/billing/plans.ts`, áp cho các tính năng tốn tiền: AI, chấm phát âm, TTS realtime, quick note, tạo lộ trình. **Ôn tập và sổ từ không bao giờ bị giới hạn.**

  | Tính năng / ngày | Khách | Free | Pro |
  |---|---|---|---|
  | Phân tích từ AI | 2 | 5 | 200 |
  | Câu ví dụ AI | 5 | 20 | 300 |
  | Mẹo ghi nhớ AI | 3 | 10 | 300 |
  | Chấm phát âm | 5 | 20 | 400 |
  | Nghe thử TTS | 10 | 30 | 500 |
  | Quick note | 3 | 15 | 300 |
  | Tạo lộ trình | 1 | 1 | 3 |

- Khi vượt hạn mức, API trả **HTTP 402** `QUOTA_EXCEEDED`. Nếu nhà cung cấp AI lỗi, lượt dùng được hoàn lại.
- `GET /api/v1/billing/me`: trả về gói hiện tại và lượt dùng hôm nay.
- `POST /api/v1/billing/webhooks/revenuecat`: webhook mua hàng trên App Store và Google Play qua RevenueCat. Có xác thực bằng secret, không xử lý trùng sự kiện, và không rút ngắn hạn Pro khi sự kiện đến sai thứ tự.
- `POST /api/v1/billing/admin/grant` (chỉ role ADMIN): kích hoạt Pro thủ công cho chuyển khoản, khuyến mãi hoặc khách B2B. Ví dụ:
  ```json
  { "email": "user@example.com", "days": 365, "source": "bank_transfer" }
  ```
  Bỏ `days` để cấp Pro trọn đời. Ngày mới được cộng dồn vào hạn đang còn.

### Paywall và trang gói (web)
- Mọi lỗi 402 tự mở sheet nâng cấp, ở bất kỳ màn hình nào. Khách được mời tạo tài khoản thay vì mua.
- Trang `/plan` (vào từ Hồ sơ → "Gói & lượt dùng") hiển thị gói hiện tại và lượt AI hôm nay.
- Nút nâng cấp hoạt động theo nền tảng:
  - **Web:** mở `VITE_PRO_CHECKOUT_URL` (ví dụ Stripe Payment Link), kèm `client_reference_id = userId`.
  - **Chưa cấu hình link:** chuyển tới trang Support (`/support?topic=upgrade`), hướng dẫn gửi email để thanh toán bằng chuyển khoản.
  - **iOS/Android native:** không hiện link thanh toán ngoài, vì Apple và Google bắt buộc dùng hệ thống thanh toán của họ cho gói thuê bao số.

### Chấm phát âm từng âm (Azure Pronunciation Assessment)
- Speech-to-text tự sửa "tink" thành "think", nên cách chấm cũ (so độ giống của chữ) không phát hiện được lỗi phát âm.
- Khi bật `AZURE_SPEECH_ENABLED`, endpoint `speech-recognize` trả thêm điểm độ chuẩn, độ trôi chảy, độ đầy đủ, ngữ điệu, cùng điểm cho **từng từ và từng âm IPA**. Nếu Azure lỗi, hệ thống tự quay về Whisper hoặc Google.
- Web chuyển bản ghi âm WebM/MP4 sang WAV 16 kHz mono trước khi gửi.
- Bài Shadowing tô màu từng âm theo điểm, kèm tối đa 2 mẹo sửa lỗi người Việt hay mắc (th, âm cuối, s/sh, z, v, r/l, nguyên âm) bằng en/vi/pt.

### Đo lường (PostHog, tùy chọn)
- Không cài SDK, không tự động ghi lại thao tác. Khi không có `VITE_POSTHOG_KEY` thì không gửi gì.
- Các event: `app_opened`, `signup_completed`, `onboarding_completed`, `review_session_started/completed`, `quota_exceeded`, `paywall_viewed`, `upgrade_clicked`, `pronunciation_assessed`.
- Chỉ gửi id ẩn danh và thuộc tính có kiểu cố định. **Không** gửi nội dung từ vựng, email, tên hay token.

## 3. Biến môi trường mới

Backend (`apps/backend/.env`):

| Biến | Ý nghĩa |
|---|---|
| `REVENUECAT_WEBHOOK_AUTH` | Giá trị header Authorization đặt trong RevenueCat. Để trống thì webhook bị tắt. |
| `SWAGGER_ENABLED` | Bật Swagger trên production (mặc định tắt). |
| `AZURE_SPEECH_ENABLED`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Bật chấm phát âm từng âm. Region gần Việt Nam: `southeastasia`. |

Frontend (biến build):

| Biến | Ý nghĩa |
|---|---|
| `VITE_PRO_CHECKOUT_URL` | Link thanh toán web. Để trống thì dùng luồng liên hệ và chuyển khoản. |
| `VITE_PRO_PRICE_MONTHLY`, `VITE_PRO_PRICE_YEARLY` | Giá hiển thị (mặc định `79.000đ` / `499.000đ`). |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Bật đo lường. |

## 4. Đã kiểm tra

- Backend: 63/63 test Jest. Có test cho hạn mức, hoàn lượt, webhook (trùng, sai thứ tự, hết hạn, hủy), bộ đọc kết quả Azure và luồng fallback sang Whisper.
- Web: toàn bộ `npm run test:web` (lint, 49 unit test, type-check, build, i18n, design token) và 8 e2e Playwright trong CI.
- Chạy thật với Postgres và Redis local: migration áp dụng thành công, paywall bật lên khi hết lượt và bộ đếm không bị trừ quá, rate limit trả 429 từ lần đăng nhập thứ 11, Swagger trả 404 khi chạy production.
- **Chưa kiểm tra với Azure thật** vì chưa có key. Định dạng phản hồi lấy theo tài liệu Azure và được kiểm bằng unit test; cần thử một lần với key thật.
- **Lưu ý khi chạy e2e local:** cổng 4173 đang bị container `web-app-1` của một dự án khác chiếm, khiến Playwright dùng nhầm server đó và báo lỗi giả. Tắt container đó, hoặc chạy e2e trên cổng khác.

## 5. Việc nên làm tiếp, xếp theo tác động

1. **Thanh toán trong app mobile:** thêm `@revenuecat/purchases-capacitor`, đăng nhập RevenueCat với `appUserID = user.id`, tạo sản phẩm `polylex_pro_monthly` / `polylex_pro_yearly` trên App Store Connect và Google Play, rồi trỏ webhook về `/api/v1/billing/webhooks/revenuecat`. Phía backend đã sẵn sàng.
2. **Thanh toán web cho Việt Nam:** Stripe Payment Link (thẻ quốc tế) và PayOS/VNPay/MoMo. Thêm một webhook tương tự RevenueCat, có thể dùng lại `BillingService.grantManually`.
3. **Push notification từ server (FCM/APNs)** nhắc ôn đúng giờ. Đây là đòn bẩy giữ chân lớn nhất.
4. **Bài cặp từ gần giống nhau (ship/sheep, think/sink, cat/cap)** tự gợi ý từ những âm bị chấm thấp.
5. **Bộ từ luyện thi có biên tập** (IELTS, TOEIC, JLPT, HSK, TOPIK). Đây là nội dung người dùng sẵn sàng trả tiền và cũng là nguồn SEO.
6. **Truyện ngắn chỉ dùng từ của chặng**, chữ sáng dần theo giọng đọc, kèm chấm đọc cả đoạn.
7. Chương trình giới thiệu bạn bè (mời một người thì cả hai được 7 ngày Pro) và thẻ chia sẻ streak.
