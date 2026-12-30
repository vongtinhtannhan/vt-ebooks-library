# Kiểm thử trình đọc

`pnpm --filter desktop test` chạy các kiểm thử TTS và giải mã TXT bằng Node, dùng các API âm thanh giả. Bộ test kiểm tra hành vi đúng sau khi sửa, khác với các script tái hiện lỗi cũ trong `audit-2026-10-28/`.

Kiểm thử React và EPUB thực trong trình duyệt:

```powershell
cd apps/desktop
$env:PLAYWRIGHT_MODULE = '<đường dẫn module playwright nếu chưa có trong node_modules>'
$env:BROWSER_EXECUTABLE = '<đường dẫn chrome.exe hoặc msedge.exe>'
node tests/run-browser.cjs
```

Runner tự mở Vite tại `127.0.0.1:1428`, dùng trình duyệt headless với hồ sơ tạm, tạo EPUB tổng hợp trong bộ nhớ rồi đóng cả máy chủ và trình duyệt. Có thể đặt `READER_TEST_URL` để dùng một Vite server có sẵn. `READER_TEST_OUTPUT` là đường dẫn JSON kết quả tùy chọn.

Các kiểm thử trình duyệt dùng React thật và EPUB.js thật; dịch vụ phát giọng trong các ca thanh điều khiển được giả lập để không phát tiếng hay gửi nội dung ra Internet. Bộ test không xác minh chất lượng âm thanh hoặc giọng Windows trên thiết bị cụ thể.
