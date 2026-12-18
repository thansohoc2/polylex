# Chạy PolyLex production trên Ubuntu (không cần mã nguồn)

Cách làm giống bản Windows ([WINDOWS.md](WINDOWS.md)): GitHub Actions build sẵn
image và đẩy lên kho riêng tư GHCR mỗi khi push `main`. Server chỉ cần Docker và
một thư mục nhỏ, không cần git, Node hay mã nguồn.

```
/opt/polylex/
  docker-compose.yml     (lấy từ thư mục này)
  update.sh              (lấy từ thư mục này)
  .env                   (tạo từ .env.example)
  backend.env            (tạo từ backend.env.example, chứa secret)
  backups/               (script tự tạo, chứa bản sao lưu database)
  deployed-tags.txt      (script tự tạo, lịch sử các bản đã chạy)
```

## 1. Cài Docker (một lần)

Áp dụng cho Ubuntu 22.04 hoặc 24.04, 64-bit (x86_64), RAM tối thiểu 4 GB
(8 GB nếu bật Whisper).

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
```

Đăng xuất rồi đăng nhập lại để quyền `docker` có hiệu lực. Docker tự chạy khi
máy khởi động.

Kiểm tra bằng `docker compose version`; phải là v2.20 trở lên.

## 2. Lấy các file cấu hình

Chép 4 file vào `/opt/polylex`, bằng `scp` từ máy của bạn hoặc tải trên GitHub
(nút "Download raw file"):

```bash
sudo mkdir -p /opt/polylex && sudo chown $USER: /opt/polylex
scp docker-compose.yml update.sh .env.example backend.env.example USER@SERVER:/opt/polylex/
```

Sau đó, trên server:

```bash
cd /opt/polylex
mv .env.example .env
mv backend.env.example backend.env
chmod 600 .env backend.env
chmod +x update.sh
```

## 3. Điền cấu hình

Tạo mật khẩu ngẫu nhiên:

```bash
openssl rand -hex 24
```

- **`.env`**: điền `POSTGRES_PASSWORD` và `REDIS_PASSWORD`. Chỉ dùng chữ và số.
- **`backend.env`**: chép các giá trị từ server production hiện tại (Gemini, R2,
  Google, Azure...). Tạo `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET` **mới**, vì
  giá trị cũ từng nằm trong git. Đổi JWT sẽ buộc mọi người đăng nhập lại.

Nếu chạy chung server với bản deploy cũ (cổng 8001/8002), đổi `HTTP_PORT` và
`BACKEND_PORT` trong `.env` sang cổng khác cho đến khi tắt bản cũ.

## 4. Cho server đọc kho image riêng tư (một lần)

Trên GitHub: Settings > Developer settings > Personal access tokens >
**Tokens (classic)**. Tạo token chỉ có quyền `read:packages`.

Trên server:

```bash
docker login ghcr.io -u TEN_TAI_KHOAN_GITHUB
```

Khi được hỏi mật khẩu, dán token vào.

## 5. Chạy

```bash
cd /opt/polylex
./update.sh
```

Script tự làm theo thứ tự:
1. tải image;
2. bật database và cache;
3. sao lưu database vào `backups/` (giữ 14 bản mới nhất);
4. chạy migration và seed;
5. bật app;
6. kiểm tra `http://localhost:8002` trả lời.

Nếu có bước lỗi, script in log và dừng lại.

Các container có `restart: unless-stopped`, nên tự bật lại khi server khởi động lại.

## 6. Chuyển dữ liệu từ bản deploy hiện tại

Bản deploy hiện tại dùng chung `shared-postgres` với các app khác. Bản mới có
Postgres riêng.

Xuất dữ liệu cũ (sửa `<user>` và `<db>` cho đúng):

```bash
docker exec shared-postgres pg_dump -U <user> -d <db> -Fc > /opt/polylex/backups/polylex.dump
```

Đưa vào database mới:

```bash
cd /opt/polylex
docker compose up -d --wait postgres
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner /backups/polylex.dump'
./update.sh
```

Chỉ để **một** bản phục vụ người dùng tại một thời điểm. Khi chuyển hẳn sang bản
mới, hãy tắt bản cũ (`docker compose -f docker-compose.deploy.yml down` trong thư
mục deploy cũ) và tắt job `deploy` cũ trong workflow. Nếu không, mỗi lần push
`main`, job cũ sẽ chạy lại bản cũ trên cổng 8001/8002.

## 7. Đưa ra Internet (tên miền vocafree.com)

Bản web và app điện thoại gọi API ở `https://vocafree.com/api/v1`. File âm thanh
nằm ở `https://media.vocafree.com`.

**DNS (Cloudflare):**

| Tên | Loại | Giá trị | Proxy |
|---|---|---|---|
| `vocafree.com` | A | IP server | Tạm để DNS only (xám) đến khi có chứng chỉ |
| `www` | CNAME | `vocafree.com` | như trên |
| `api` | A | IP server | như trên |

`media.vocafree.com` **không** tạo bằng tay. Vào Cloudflare > R2 > bucket đang dùng >
Settings > **Custom Domains** > Connect domain > `media.vocafree.com`. Sau đó
sửa `R2_PUBLIC_URL=https://media.vocafree.com` trong `backend.env`.

**Nginx và HTTPS trên server:**

```bash
apt-get install -y nginx certbot python3-certbot-nginx
```

Chép nội dung file `.ngnix` ở gốc repo vào `/etc/nginx/sites-available/polylex`, rồi:

```bash
ln -sf /etc/nginx/sites-available/polylex /etc/nginx/sites-enabled/polylex && rm -f /etc/nginx/sites-enabled/default && nginx -t && systemctl reload nginx
```

Khi `dig +short vocafree.com` đã ra IP server:

```bash
certbot --nginx -d vocafree.com -d www.vocafree.com -d api.vocafree.com --redirect
```

Sau đó có thể bật lại Proxy (đám mây cam) trên Cloudflare, với SSL/TLS mode là
**Full (strict)**.

**Tường lửa:** Docker mở cổng 8002 ra ngoài và bỏ qua `ufw`. Dùng Firewall của
Vultr (hoặc nhà cung cấp server) chỉ cho phép 22, 80, 443.

## 8. Tự cập nhật mỗi khi push `main` (tùy chọn)

1. GitHub repo > Settings > Actions > Runners > **New self-hosted runner** > Linux.
   - Làm theo hướng dẫn trên trang đó.
   - Khi được hỏi label, thêm `polylex-images`.
   - Cài runner dưới user đã `docker login` và thuộc nhóm `docker`, rồi chạy nó
     như service: `sudo ./svc.sh install $USER && sudo ./svc.sh start`.
2. GitHub repo > Settings > Secrets and variables > Actions > **Variables**:
   - `UBUNTU_DEPLOY_ENABLED` = `true`
   - `UBUNTU_POLYLEX_DIR` = `/opt/polylex` (chỉ cần nếu dùng thư mục khác)

Từ đó, mỗi lần push `main`, job `deploy-ubuntu` chạy `update.sh` với đúng bản vừa
build (tag `sha-xxxxxxx`). Muốn tắt, đổi biến thành `false`.

## Lệnh hay dùng

| Việc | Lệnh (chạy trong `/opt/polylex`) |
|---|---|
| Cập nhật bản mới nhất | `./update.sh` |
| Chạy một bản cụ thể | `./update.sh --tag sha-1a2b3c4` |
| Quay về bản trước | `./update.sh --rollback` |
| Xem trạng thái | `docker compose ps` |
| Xem log backend | `docker compose logs -f --tail 200 backend` |
| Tắt toàn bộ (giữ dữ liệu) | `docker compose down` |
| Sao lưu ngay | `docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /backups/manual.dump'` |

`--rollback` chỉ đổi code. Migration database không tự quay lại, nên chỉ dùng khi
bản cũ vẫn chạy được với database hiện tại. Nếu không, khôi phục từ một file trong
`backups/` như ở mục 6.

**Không** chạy `docker compose down -v`: lệnh này xóa luôn dữ liệu database.

Nên chép thư mục `backups/` sang nơi khác định kỳ (ví dụ R2 hoặc một máy khác),
vì nếu ổ đĩa server hỏng thì các bản sao lưu nằm trên đó cũng mất theo.

## Bật Whisper (nhận dạng giọng nói tại máy)

Sửa trong `.env`:

```
COMPOSE_PROFILES=whisper
WHISPER_STT_ENABLED=true
```

Sau đó chạy lại `./update.sh`.
