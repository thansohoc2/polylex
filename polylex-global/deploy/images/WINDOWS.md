# Chạy PolyLex production trên Windows (không cần mã nguồn)

GitHub Actions build sẵn 3 image (backend, frontend, whisper-stt) và đẩy lên kho
image riêng tư của GitHub (GHCR) mỗi khi có push lên `main`. Máy Windows chỉ cần
Docker Desktop và **một thư mục nhỏ** gồm các file trong thư mục này. Không cần git,
Node hay mã nguồn.

```
C:\polylex\
  docker-compose.yml     (lấy từ thư mục này)
  update.ps1             (lấy từ thư mục này)
  .env                   (tạo từ .env.example)
  backend.env            (tạo từ backend.env.example, chứa secret)
  backups\               (script tự tạo, chứa bản sao lưu database)
  deployed-tags.txt      (script tự tạo, lịch sử các bản đã chạy)
```

## 1. Yêu cầu máy

- Windows 10 22H2 hoặc Windows 11, 64-bit, RAM tối thiểu 8 GB (16 GB nếu bật Whisper).
- Ổ đĩa trống tối thiểu 30 GB.
- Bật ảo hóa (Virtualization) trong BIOS.

## 2. Cài Docker Desktop (một lần)

1. Mở PowerShell **Run as administrator**, chạy `wsl --install`, rồi khởi động lại máy.
2. Tải và cài Docker Desktop từ docker.com. Chọn "Use WSL 2".
3. Trong Docker Desktop > Settings > General, bật **Start Docker Desktop when you sign in**.
4. Docker Desktop chỉ chạy khi có người đăng nhập Windows. Với máy làm server, bật
   tự đăng nhập (chạy `netplwiz`) và tắt chế độ Sleep (Settings > System > Power).

Kiểm tra: mở PowerShell, chạy `docker version`. Phải thấy cả phần Client và Server.

## 3. Lấy 4 file cấu hình

Tạo thư mục `C:\polylex`. Chép 4 file sau vào đó, bằng cách tải từng file trên
trang GitHub (nút "Download raw file") hoặc chép qua USB:

- `docker-compose.yml`
- `update.ps1`
- `.env.example`, đổi tên thành `.env`
- `backend.env.example`, đổi tên thành `backend.env`

Windows chặn script tải từ Internet. Mở PowerShell tại `C:\polylex` và chạy:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
Unblock-File .\update.ps1
```

## 4. Điền cấu hình

Tạo mật khẩu ngẫu nhiên, mỗi lần chạy ra một chuỗi mới:

```powershell
-join ((48..57) + (65..90) + (97..122) | Get-Random -Count 40 | ForEach-Object { [char]$_ })
```

- **`.env`**: điền `POSTGRES_PASSWORD` và `REDIS_PASSWORD`. Chỉ dùng chữ và số.
- **`backend.env`**: chép các giá trị từ server production hiện tại (Gemini, R2,
  Google, Azure...). Tạo `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET` **mới** bằng
  lệnh trên, vì giá trị cũ từng nằm trong git. Đổi JWT sẽ buộc mọi người đăng nhập lại.

Không đưa hai file này lên git, chat hay email.

## 5. Cho máy đọc kho image riêng tư (một lần)

1. Trên GitHub: Settings > Developer settings > Personal access tokens > **Tokens (classic)**.
   Tạo token chỉ có quyền `read:packages`.
2. Trên máy Windows:

```powershell
docker login ghcr.io -u TEN_TAI_KHOAN_GITHUB
```

Khi được hỏi mật khẩu, dán token vào. Docker nhớ token này cho các lần sau.

## 6. Chạy

```powershell
cd C:\polylex
.\update.ps1
```

Script tự làm theo thứ tự:
1. tải image mới;
2. bật database và cache;
3. sao lưu database vào `backups\` (giữ 14 bản mới nhất);
4. chạy migration và seed;
5. bật app;
6. kiểm tra trang `http://localhost:8002` trả lời.

Nếu có bước lỗi, script in log và dừng lại.

## 7. Chuyển dữ liệu từ server cũ (nếu cần)

Trên server cũ, xuất database (sửa `<user>` và `<db>` cho đúng):

```bash
docker exec shared-postgres pg_dump -U <user> -d <db> -Fc > polylex.dump
```

Chép `polylex.dump` vào `C:\polylex\backups\`, rồi trên Windows chạy:

```powershell
docker compose up -d --wait postgres
docker compose exec -T postgres sh -c 'pg_restore -U $POSTGRES_USER -d $POSTGRES_DB --clean --if-exists --no-owner /backups/polylex.dump'
.\update.ps1
```

Chỉ để **một** máy phục vụ người dùng tại một thời điểm. Nếu hai máy cùng chạy,
dữ liệu sẽ tách thành hai database khác nhau.

## 8. Đưa ra Internet

Bản web đã build sẵn gọi API ở `https://vocafree.com/api/v1`. Vì vậy, tên miền
`vocafree.com` phải trỏ về máy Windows này thì trang mới dùng được dữ liệu của máy này.

Cách khuyên dùng là **Cloudflare Tunnel** (cài `cloudflared` trên Windows). Cách này:
- không cần mở port trên router;
- có HTTPS sẵn;
- vẫn chạy được khi nhà mạng đổi IP.

Tạo tunnel cho `vocafree.com` trỏ tới `http://localhost:8002`. Frontend tự chuyển
`/api` sang backend.

Muốn dùng tên miền khác: sửa `VITE_API_BASE_URL` trong
`apps/frontend/.env.production`, rồi push để build lại image.

## 9. Tự cập nhật mỗi khi push `main` (tùy chọn)

1. GitHub repo > Settings > Actions > Runners > **New self-hosted runner** > Windows.
   Làm theo hướng dẫn trên trang đó, và khi được hỏi label thì thêm `windows`.
   - Để runner **chạy dưới tài khoản Windows đã cài Docker** và đã `docker login`.
     Không dùng tài khoản mặc định NETWORK SERVICE, vì tài khoản đó không dùng
     được Docker Desktop.
2. GitHub repo > Settings > Secrets and variables > Actions > **Variables**:
   - `WINDOWS_DEPLOY_ENABLED` = `true`
   - `WINDOWS_POLYLEX_DIR` = `C:\polylex` (chỉ cần nếu dùng thư mục khác)

Từ đó, mỗi lần push `main`, job `deploy-windows` chạy `update.ps1` với đúng bản
vừa build (tag `sha-xxxxxxx`). Muốn tắt, đổi biến thành `false`.

## Lệnh hay dùng

| Việc | Lệnh (chạy trong `C:\polylex`) |
|---|---|
| Cập nhật bản mới nhất | `.\update.ps1` |
| Chạy một bản cụ thể | `.\update.ps1 -Tag sha-1a2b3c4` |
| Quay về bản trước | `.\update.ps1 -Rollback` |
| Xem trạng thái | `docker compose ps` |
| Xem log backend | `docker compose logs -f --tail 200 backend` |
| Tắt toàn bộ (giữ dữ liệu) | `docker compose down` |
| Sao lưu ngay | `docker compose exec -T postgres sh -c 'pg_dump -U $POSTGRES_USER -d $POSTGRES_DB -Fc -f /backups/manual.dump'` |

`-Rollback` chỉ đổi code. Migration database không tự quay lại, nên chỉ dùng khi
bản cũ vẫn chạy được với database hiện tại. Nếu không, khôi phục từ một file trong
`backups\` như ở mục 7.

**Không** chạy `docker compose down -v`: lệnh này xóa luôn dữ liệu database.

## Bật Whisper (nhận dạng giọng nói tại máy)

Image Whisper nặng (vài GB) và tốn CPU. Muốn bật, sửa trong `.env`:

```
COMPOSE_PROFILES=whisper
WHISPER_STT_ENABLED=true
```

Sau đó chạy lại `.\update.ps1`.
