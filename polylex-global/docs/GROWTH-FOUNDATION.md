# Nền móng tăng trưởng và kiếm tiền (nhánh `feat/growth-foundation`)

Tài liệu này mô tả những gì nhánh này thêm vào, việc **bắt buộc** phải làm trước khi deploy, và các bước nên làm tiếp.

## 1. Việc bắt buộc trước khi merge và deploy

1. **Đổi JWT secret trên production ngay.** Hai giá trị `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` từng nằm trong `.env.deploy.example` và vẫn còn trong lịch sử git. File `.env` local cũng đang dùng đúng hai giá trị này. Ai có quyền đọc repo đều tự ký được token và đăng nhập vào bất kỳ tài khoản nào.
   ```bash
   openssl rand -base64 48   # chạy 2 lần, mỗi secret một giá trị khác nhau
   ```
   Đổi xong thì mọi người dùng phải đăng nhập lại một lần. Backend in dòng `[Security] ...` lúc khởi động nếu vẫn còn dùng secret mẫu hoặc secret đã lộ.
2. **Chạy migration** `20261218000000_add_billing_and_usage`, `20261218010000_add_referrals` và `20261218020000_add_learner_insights`. Cả hai chỉ thêm cột và bảng, không đụng dữ liệu cũ:
   ```bash
   npm run migrate:deploy --workspace=apps/backend
   ```
3. **Kiểm tra `GOOGLE_CLIENT_ID_WEB` trên server production** có đúng bằng client ID mà web dùng (`VITE_GOOGLE_CLIENT_ID_WEB`). Backend giờ từ chối token Google cấp cho app khác, nên nếu giá trị này sai hoặc trống thì đăng nhập Google trên web sẽ hỏng. Sau khi deploy, thử đăng nhập Google một lần.
4. Nhánh này **chưa được push**. Push lên `main` sẽ tự deploy qua GitHub Actions.

## 2. Những gì đã thêm

### Bảo mật và chi phí
- Rate limit tính **theo người dùng** khi đã đăng nhập (120 request/phút), theo IP + email khi đăng nhập/đăng ký (10 và 5 lần/phút), cộng một ngưỡng chống flood rộng theo IP (1200/phút). Lý do: nhà mạng di động Việt Nam cho hàng nghìn thuê bao dùng chung một IP (CGNAT), nên giới hạn thuần theo IP sẽ chặn nhầm người thật. Phiên khách `/auth/demo` 30/giờ.
- Thêm header bảo mật bằng `helmet`. `trust proxy` chỉ tin các hop nội bộ (nginx), để client không giả được IP.
- Swagger tắt khi `NODE_ENV=production`, trừ khi đặt `SWAGGER_ENABLED=true`.
- Sửa lỗi lệch một khi đếm: giới hạn tạo lộ trình cho phép 4 trong khi thông báo nói 3.
- Sửa lỗi có sẵn: trang Phân tích từ báo lỗi 400 khi thiếu `cefrLevel` / `partOfSpeech`.
- **Sửa lỗ hổng chiếm tài khoản có sẵn (nghiêm trọng):** khi đăng nhập Zalo, email do app gửi lên (`zaloProfile.email`, không được xác minh) được dùng để nối vào tài khoản có sẵn cùng email. Ai có một token Zalo hợp lệ bất kỳ đều có thể đăng nhập vào tài khoản của người khác chỉ bằng cách gửi email của họ. Giờ chỉ nối theo email khi nhà cung cấp xác nhận email đã được xác minh (Google, Apple). Tài khoản Zalo cũ vẫn đăng nhập bình thường vì được nhận diện qua Zalo ID.
- **Sửa lỗi dùng token của app khác (có sẵn):** token Google (web), Apple và Facebook trước đây không được kiểm tra là cấp cho PolyLex. Giờ backend kiểm tra audience/app id. Apple dùng `APPLE_CLIENT_IDS` (mặc định là bundle id iOS và Services ID web hiện tại). Facebook cần `FACEBOOK_APP_ID`/`FACEBOOK_APP_SECRET`, nhưng app hiện không có nút Facebook nên không ảnh hưởng.
- Email so sánh không phân biệt hoa thường: `An@Gmail.com` và `an@gmail.com` là một tài khoản.
- Job dọn tài khoản khách (tùy chọn, mặc định **tắt**): mỗi ngày 3 giờ sáng xóa tài khoản khách cũ hơn 30 ngày và không ôn tập trong 30 ngày. Bật bằng `GUEST_CLEANUP_ENABLED=true`. Đây là xóa vĩnh viễn nên hãy bật có chủ đích.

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

### Mời bạn bè: cả hai được 7 ngày Pro
- Mỗi tài khoản có mã mời 7 ký tự (bỏ các ký tự dễ nhầm như 0/O, 1/I/L). Trang `/invite` có nút chia sẻ (share sheet trên điện thoại) và sao chép link `.../register?ref=MÃ`.
- Người được mời mở link thì thấy banner "Bạn được mời! Đăng ký để nhận 7 ngày Pro miễn phí". Mã được nhớ cho tới khi đăng ký, bằng email hoặc Google/Apple, rồi tự áp dụng.
- Chống lạm dụng: chỉ tài khoản tạo trong 14 ngày gần đây mới dùng được mã, mỗi tài khoản chỉ một lần. Không tự mời chính mình, không mời chéo A↔B. Người mời nhận thưởng tối đa 10 lần mỗi 30 ngày. Khách không có mã. Có xử lý trường hợp hai request đồng thời.
- Ngày Pro được cộng dồn và không bao giờ rút ngắn gói Pro trọn đời.
- Lối vào: Hồ sơ, dashboard và paywall ("Hoặc mời bạn bè: cả hai cùng nhận 7 ngày Pro"). Paywall vì thế luôn có lối ra không mất tiền nhưng vẫn mang về người dùng mới.

### Phòng gym phát âm
- Trang `/pronunciation-gym`: 11 cặp âm tiếng Anh người Việt hay nhầm (/ɪ/–/iː/ ship–sheep, /θ/–/s/ think–sink, /ð/–/d/, /s/–/ʃ/, /l/–/r/, âm cuối cap–cab, /æ/–/e/, /v/–/b/, /z/–/s/, /tʃ/–/ʃ/, /ʊ/–/uː/).
- Nghe một từ rồi chọn đúng từ. Mỗi lượt 10 từ, dùng hết các cặp rồi mới lặp. Chọn sai thì nghe chậm cả hai từ, kèm mẹo cách phát âm cho cả hai âm.
- Điểm từng cặp lưu trên máy. Trang tự gợi ý cặp chưa luyện hoặc cặp yếu nhất.
- Không tốn chi phí server vì dùng giọng đọc của thiết bị. Giọng đọc được gọi ngay trong cú chạm để iOS Safari cho phép phát.

### Cá nhân hóa lộ trình theo cách học của từng người
Mỗi lần tạo lộ trình, backend đọc lại quá trình học của người đó rồi điều chỉnh lộ trình mới.

**1. Đo (không dùng AI, `personalization/learner-signals.ts`).** Từ lịch sử ôn tập, tính ra các số liệu dưới đây. Nếu 21 ngày gần nhất có từ 60 câu trả lời trở lên thì chỉ dùng 21 ngày đó, để người vừa tiến bộ (hoặc vừa sa sút) được đánh giá theo hiện tại; nếu không đủ thì dùng 90 ngày:
- tỉ lệ nhớ chung, theo xu hướng, theo dạng bài, theo trình độ CEFR và theo từ loại;
- số ngày học, chuỗi ngày, số ngày nghỉ gần nhất;
- những từ hay quên, những từ người học tự thêm (sở thích), tốc độ đi hết mỗi chặng của các lộ trình cũ;
- số từ đã học đang đến hạn ôn (không tính từ mới chưa học lần nào), quy ra số ngày ôn theo nhịp thường ngày của người đó.

**2. Quyết định (quy tắc cố định, dễ kiểm chứng, `planPath`).**

| Tín hiệu | Điều chỉnh |
|---|---|
| Nhớ ≥85% từ ở trình độ khởi điểm (≥40 lần trả lời) | Bắt đầu cao hơn một bậc |
| Nhớ <55% (≥30 lần) | Bắt đầu thấp hơn một bậc |
| Nhớ <60% hoặc ≥8 từ hay quên | Chặng nhỏ, 6–8 từ |
| Nhớ ≥85% và học ≥12 ngày/tháng | Chặng lớn, 12–15 từ |
| Mỗi chặng mất ≥7 ngày, hoặc bỏ dở lộ trình cũ | Ít chặng hơn, 4–5 chặng |
| Nghỉ ≥14 ngày | Chặng 1 là chặng khởi động nhẹ |
| Tồn ≥60 từ đến hạn ôn, bằng ≥4 ngày ôn thường ngày | Chặng 6–8 từ, tối đa 5 chặng, chỉ đưa lại 4 từ cũ; AI khuyên ôn bớt trước |
| 21 ngày gần đây nhớ cao hơn trước đó ≥15 điểm | Báo cho người học biết họ đang tiến bộ |
| Có từ hay quên | Tối đa 8 từ được đưa lại, rải đều tối đa 2 từ mỗi chặng, kèm câu ví dụ mới |
| Nghe, gõ từ hoặc một từ loại thấp hơn mức chung >15 điểm | Hướng dẫn riêng cho AI khi chọn từ và viết câu ví dụ |
| ≥5 từ tự thêm | Câu ví dụ gắn với chủ đề người học quan tâm |

**Khi tạo lộ trình:**
- Không giao lại từ người học đã có trong bộ ôn (kể cả từ đang học dở), trừ các từ hay quên được đưa lại có chủ đích.
- AI được xin dư khoảng 20% số từ mỗi chặng, app lọc rồi cắt về đúng số đã định.
- Gemini phải trả đúng khuôn JSON (structured output), vì phản hồi dài đôi khi bị chèn chữ lạc làm hỏng cả lộ trình.
- App loại các từ AI tự đánh số để né quy tắc không lặp (ví dụ "advocate_v2").
- Từ đã có trong kho dùng chung chỉ được điền trường còn trống, không bị ghi đè trình độ, câu ví dụ hay bản dịch. Trước đây mỗi lộ trình mới ghi đè các trường này cho mọi người dùng.

**3. Diễn giải (Gemini, `AiService.analyzeLearner`).** AI viết nhận xét ngắn, điểm mạnh, việc nên tập trung, việc nên làm tiếp (chỉ nhắc tính năng có thật trong app), và vài gợi ý cho lần tạo lộ trình sau. Kết quả lưu ở bảng `learner_insights`. AI chỉ chạy lại khi dữ liệu thay đổi và bản cũ đã quá 6 giờ, hoặc khi người học bấm "Phân tích lại" (cách nhau tối thiểu 2 phút). Nếu AI lỗi, lộ trình vẫn được tạo bằng quy tắc ở bước 2.

**Người học thấy gì:**
- Trang **Hồ sơ học tập** (`/learning-profile`, có ở Trang chủ và Hồ sơ): nhận xét của AI, số liệu, tỉ lệ nhớ theo dạng bài, từ hay quên, và lộ trình tiếp theo sẽ được điều chỉnh ra sao.
- Màn **Tạo lộ trình** cho xem trước các điều chỉnh, theo đúng trình độ mục tiêu đang chọn.
- Mỗi lộ trình đã cá nhân hóa có mục **"Vì sao lộ trình này hợp với bạn"**.

API: `GET /personalization/insight?languageCode=&targetCefrLevel=` (30 lần/giờ), `POST /personalization/insight/refresh` (10 lần/giờ, gửi kèm kết quả Gym phát âm).

### Đo lường (PostHog, tùy chọn)
- Không cài SDK, không tự động ghi lại thao tác. Khi không có `VITE_POSTHOG_KEY` thì không gửi gì.
- Các event: `app_opened`, `signup_completed`, `onboarding_completed`, `review_session_started/completed`, `quota_exceeded`, `paywall_viewed`, `upgrade_clicked`, `pronunciation_assessed`, `invite_shared`, `referral_redeemed`, `pronunciation_gym_round`, `learning_profile_refreshed`.
- Chỉ gửi id ẩn danh và thuộc tính có kiểu cố định. **Không** gửi nội dung từ vựng, email, tên hay token.

## 3. Biến môi trường mới

Backend (`apps/backend/.env`):

| Biến | Ý nghĩa |
|---|---|
| `REVENUECAT_WEBHOOK_AUTH` | Giá trị header Authorization đặt trong RevenueCat. Để trống thì webhook bị tắt. |
| `SWAGGER_ENABLED` | Bật Swagger trên production (mặc định tắt). |
| `AZURE_SPEECH_ENABLED`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Bật chấm phát âm từng âm. Region gần Việt Nam: `southeastasia`. |
| `APPLE_CLIENT_IDS` | Audience hợp lệ của Sign in with Apple, phân cách bằng dấu phẩy. Mặc định đã đúng với app hiện tại. |
| `GUEST_CLEANUP_ENABLED`, `GUEST_RETENTION_DAYS` | Bật job xóa tài khoản khách không hoạt động (mặc định tắt, 30 ngày). |

Frontend (biến build):

| Biến | Ý nghĩa |
|---|---|
| `VITE_PRO_CHECKOUT_URL` | Link thanh toán web. Để trống thì dùng luồng liên hệ và chuyển khoản. |
| `VITE_PRO_PRICE_MONTHLY`, `VITE_PRO_PRICE_YEARLY` | Giá hiển thị (mặc định `79.000đ` / `499.000đ`). |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Bật đo lường. |
| `VITE_PUBLIC_WEB_URL` | Domain dùng trong link mời. Mặc định là domain đang chạy, hoặc `https://vocafree.com` trên app native. |

## 4. Đã kiểm tra

- Backend: 87/87 test Jest và type-check. Có test cho hạn mức, hoàn lượt, webhook (trùng, sai thứ tự, hết hạn, hủy), bộ đọc kết quả Azure, fallback sang Whisper, lỗ hổng Zalo, token Google của app khác, email hoa thường, khóa rate limit, job dọn khách và các luật của chương trình mời.
- Web: toàn bộ `npm run test:web` (lint, 56 unit test, type-check, build, i18n 489 khóa, design token). Playwright: 8 e2e trong CI, cộng kiểm tra trợ năng (axe) cho `/invite` và `/pronunciation-gym`.
- Chạy thật luồng mời: mở link mời, đăng ký trên giao diện di động, cả hai bên nhận đúng 7 ngày Pro. Các trường hợp tự mời, mã sai, dùng mã lần hai và khách đều bị từ chối đúng mã lỗi. Job dọn khách chỉ xóa đúng tài khoản khách cũ không hoạt động.
- Chạy thật phòng gym: một lượt 10 từ, điểm được lưu và gợi ý chuyển sang cặp tiếp theo.
- Chạy thật với Postgres và Redis local: migration áp dụng thành công, paywall bật lên khi hết lượt và bộ đếm không bị trừ quá, rate limit trả 429 từ lần đăng nhập thứ 11, Swagger trả 404 khi chạy production.
- Cá nhân hóa (cập nhật cuối): backend 102/102 test Jest, web `test:web` đạt (57 unit test, i18n 577 khóa), Playwright 11/11 gồm trợ năng cho `/learning-profile`. Đã chạy thật với Gemini cho 3 người học giả lập (nhớ tốt, nhớ kém, nghỉ 30 ngày): người nhớ tốt nhận lộ trình B2 với chặng 8–11 từ; người nhớ kém nhận 4 chặng 6–7 từ, bắt đầu từ A1, có 6 từ hay quên được rải mỗi chặng 1–2 từ; người nghỉ lâu nhận 4 chặng có chặng khởi động. Tài khoản thử là `persona-*@example.test`, chỉ có ở database local.
- **Chưa kiểm tra với Azure thật** vì chưa có key. Định dạng phản hồi lấy theo tài liệu Azure và được kiểm bằng unit test; cần thử một lần với key thật.
- **Chưa thử đăng nhập Google/Apple thật** sau khi thêm kiểm tra audience, vì cần tài khoản thật. Logic được kiểm bằng unit test. Xem mục 1, bước 3.
- **Lưu ý khi chạy e2e local:** cổng 4173 đang bị container `web-app-1` của một dự án khác chiếm, khiến Playwright dùng nhầm server đó và báo lỗi giả. Tắt container đó, hoặc chạy e2e trên cổng khác.

## 5. Việc nên làm tiếp, xếp theo tác động

1. **Thanh toán trong app mobile:** thêm `@revenuecat/purchases-capacitor`, đăng nhập RevenueCat với `appUserID = user.id`, tạo sản phẩm `polylex_pro_monthly` / `polylex_pro_yearly` trên App Store Connect và Google Play, rồi trỏ webhook về `/api/v1/billing/webhooks/revenuecat`. Phía backend đã sẵn sàng.
2. **Thanh toán web cho Việt Nam:** Stripe Payment Link (thẻ quốc tế) và PayOS/VNPay/MoMo. Thêm một webhook tương tự RevenueCat, có thể dùng lại `BillingService.grantManually`.
3. **Push notification từ server (FCM/APNs)** nhắc ôn đúng giờ. Đây là đòn bẩy giữ chân lớn nhất.
4. **Nối phòng gym với chấm phát âm:** khi Azure chấm một âm thấp (ví dụ /θ/), gợi ý ngay cặp tương ứng trong gym. Thêm bước "nói" vào gym, chấm bằng Azure.
5. **Bộ từ luyện thi có biên tập** (IELTS, TOEIC, JLPT, HSK, TOPIK). Đây là nội dung người dùng sẵn sàng trả tiền và cũng là nguồn SEO.
6. **Truyện ngắn chỉ dùng từ của chặng**, chữ sáng dần theo giọng đọc, kèm chấm đọc cả đoạn.
7. Thẻ chia sẻ streak và kết quả gym (ảnh đẹp, kèm link mời). Đây là vòng lặp lan truyền tiếp theo, dựa trên chương trình mời đã có.
8. Đo phễu bằng PostHog ngay khi có key: mở app → đăng ký → ôn tập đầu tiên → paywall → nâng cấp, và tỷ lệ mời → đăng ký. Quyết định giá và hạn mức dựa trên số liệu thật thay vì phỏng đoán.
