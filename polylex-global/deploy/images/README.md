# Chạy PolyLex từ image dựng sẵn (không cần mã nguồn)

Mỗi lần push `main`, GitHub Actions (job `publish-images`) build sẵn các image và
đẩy lên GHCR riêng tư:

- `ghcr.io/thansohoc2/polylex-backend`
- `ghcr.io/thansohoc2/polylex-frontend`
- `ghcr.io/thansohoc2/polylex-whisper-stt`

Mỗi image có hai tag: `latest` và `sha-<commit>`. Máy chạy production chỉ cần
Docker và các file trong thư mục này.

| Máy | Hướng dẫn | Script cập nhật |
|---|---|---|
| Ubuntu | [UBUNTU.md](UBUNTU.md) | `update.sh` |
| Windows | [WINDOWS.md](WINDOWS.md) | `update.ps1` |

Hai hệ điều hành dùng chung `docker-compose.yml`, `.env.example` và
`backend.env.example`.
