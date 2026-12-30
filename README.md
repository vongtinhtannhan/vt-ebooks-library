# VT Book Library

Ứng dụng Windows để quản lý và đọc sách điện tử (Tauri 2, Rust, React, SQLite).

*A Windows desktop e-book library and reader.*

## Tính năng

- Quét thư mục, kéo thả, bộ sưu tập, thẻ, yêu thích, chấm sao, tìm sách trùng, thùng rác.
- Đọc EPUB, PDF, DJVU, MOBI, PRC, AZW3, TXT, FB2, DOCX, ODT, RTF, Markdown, HTML, CHM và truyện CBZ, CBR, CB7, CBT.
- Bôi đen và sao chép chữ, OCR của Windows, tìm trong nội dung, ghi chú và đánh dấu, đọc thành tiếng.
- Kho sách OPDS, chuyển định dạng (cần Calibre), sao lưu tự động.

## Chạy từ mã nguồn

Cần Node.js 22, pnpm, Rust và [các yêu cầu của Tauri](https://tauri.app/start/prerequisites/) trên Windows.

```powershell
pnpm install
pnpm dev
```

Kiểm thử và build bản cài:

```powershell
pnpm test
cargo test --workspace
pnpm build
```

## Dịch vụ trực tuyến

Tra metadata (Open Library), tra từ (Wiktionary) và giọng đọc Google Translate gửi dữ liệu ra Internet khi bạn dùng đến.

## Giấy phép

[GPL-2.0-or-later](LICENSE). Đọc [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) trước khi phát hành bản cài.
