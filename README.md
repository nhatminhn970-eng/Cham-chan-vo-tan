# CHẠM TRÁN VÔ TẬN — Co-op Online (tối đa 4 người)

Dự án giữ lại game HTML nền và bổ sung máy chủ Node.js + Socket.IO. Bản này là **co-op prototype có host làm nguồn mô phỏng thế giới**, không phải MMO/server-authoritative hoàn chỉnh.

## Tính năng

- Tạo phòng / tham gia bằng mã 6 ký tự, tối đa 4 người.
- Đồng bộ hiện diện đồng đội: vị trí, góc nhìn, HP, class và vũ khí.
- Chủ phòng bắt đầu trận; người tham gia muộn nhận snapshot gần nhất của trận đang chạy.
- Snapshot thế giới 10 lần/giây: quái, đạn, loot, ụ súng, vật cản, nhà an toàn, cổng dịch chuyển, bẫy, băng, két, beacon, wave và vòng bo.
- Chủ phòng mô phỏng quái; AI chọn mục tiêu trong số người chơi gần nhất. Sát thương lên đồng đội được relay qua server.
- Yêu cầu bắn, EMP và dựng ụ súng của đồng đội được kiểm tra cơ bản rồi chuyển cho host mô phỏng.
- Nhặt loot của người không phải host được gửi yêu cầu; host kiểm tra khoảng cách, xóa loot và phát kết quả cho cả phòng.
- Host migration: khi host rời phòng, người tiếp theo được bầu làm host và nhận snapshot cuối cùng còn lưu trong RAM.
- Tự kết nối lại và thử vào lại phòng cũ khi Socket.IO reconnect trong lúc server/phòng còn tồn tại.
- Sao lưu tiến trình meta (tiền, cấp, XP, thống kê, nâng cấp, thành tựu) vào `DATA_DIR/profiles.json`; dữ liệu localStorage vẫn được giữ.
- Chat World / Party / Clan / DM; ping vị trí; `/health` để kiểm tra tiến trình server.

## Chạy local

Yêu cầu Node.js 20+.

```bash
npm install
npm start
```

Mở `http://localhost:3000` trên nhiều trình duyệt / thiết bị. Không mở HTML bằng `file://` để chơi online.

## Đưa lên cloud (Render)

1. Upload toàn bộ thư mục dự án lên GitHub.
2. Trên Render chọn **New → Blueprint**, chọn repository.
3. Render đọc `render.yaml`, cài dependencies và chạy `npm start`.
4. Mở URL HTTPS của dịch vụ và gửi cho người chơi khác.

Nếu frontend chạy ở domain riêng, đặt `CORS_ORIGIN` thành domain đó. Dùng cùng URL Render cho cả game và server thì không cần nhập Server URL trong game.

### Lưu dữ liệu bền vững trên cloud

Server ghi hồ sơ vào `DATA_DIR/profiles.json` (mặc định `./data/profiles.json`). Ổ đĩa của một số gói hosting miễn phí có thể bị xóa khi redeploy/restart. Để giữ hồ sơ lâu dài, cần gắn persistent disk/volume theo gói hosting và đặt biến `DATA_DIR` trỏ tới mount path, ví dụ `/var/data`. Nếu không gắn volume, hãy coi server profile là bản sao lưu tạm; localStorage vẫn là bản lưu chính ở trình duyệt.

## Cách chơi

1. Một người đặt tên rồi bấm **Tạo phòng**.
2. Gửi mã phòng 6 ký tự cho tối đa 3 người khác.
3. Những người còn lại nhập mã và bấm **Vào phòng**.
4. Chủ phòng chọn map/mode rồi bắt đầu trận.
5. Mở bảng Đội online để chat hoặc gửi ping.

## Giới hạn còn lại — đọc trước khi public

- Đây vẫn là host-authoritative prototype. Host chạy AI, projectile, va chạm và phần lớn logic wave; các client khác nhận snapshot và vẫn có một phần mô phỏng cục bộ giữa các snapshot.
- HP đồng đội được relay cơ bản, nhưng armor/shield/perk của người bị đánh được xử lý ở client của họ; chưa có mô phỏng sát thương server-authoritative đầy đủ.
- Két và beacon tương tác vẫn do host xử lý. Loot được host kiểm tra và phát kết quả nhặt, nhưng XP/tiền/nhiệm vụ vẫn được tính ở client nhận loot; chưa có ledger kinh tế phía server.
- Người chơi dùng `profileKey` ngẫu nhiên lưu trong localStorage để sao lưu hồ sơ. Đây chưa phải tài khoản đăng nhập; không có email/password, xác minh danh tính hay quy trình khôi phục khóa.
- Hồ sơ JSON không mã hóa và không thay thế database có backup. Cần persistent disk/volume để tránh mất dữ liệu khi hosting xóa filesystem.
- Phòng và snapshot thế giới chỉ lưu trong RAM; server restart/redeploy sẽ xóa phòng/trận. Reconnect chỉ hoạt động khi tiến trình và phòng vẫn còn tồn tại.
- Chưa có Redis adapter, matchmaking, chống gian lận mạnh, report/block, công cụ kiểm duyệt chat, hoặc kiểm thử tải nhiều phòng.
- Cloud chưa được deploy tự động. Chủ dự án cần đưa mã nguồn lên GitHub và kết nối tài khoản hosting.

Không nên quảng cáo bản này là MMO hoặc co-op combat đồng bộ hoàn chỉnh. Trước khi public rộng, bước tiếp theo là chuyển mô phỏng combat, HP/armor, loot ledger và phần thưởng sang server-authoritative, sau đó thêm database, xác thực tài khoản và moderation.

## Vận hành và an toàn

- Giữ HTTPS/WSS khi public.
- Giới hạn tốc độ chat/ping/fire/loot và lọc ký tự điều khiển đã có, nhưng vẫn cần report/block và kiểm duyệt trước khi mở rộng cộng đồng.
- Không gửi mật khẩu, địa chỉ nhà hoặc thông tin cá nhân trong chat.


## Expansion Hub 2.0
The client includes an optional **Trung tâm mở rộng** panel with: base center progression, workshop/medbay/watchtower/greenhouse upgrades, crafting recipes, companion selection and levels, manually claimable quest rewards, a local clan profile, a rotating season label, exploration notes, and JSON import/export. The original game and multiplayer panel remain in place.

**Scope note:** these new management systems currently save in the browser's localStorage. They are not synchronized to other co-op players and quest claims are not yet verified against match events. The season display is a lightweight calendar rotation, not a fully simulated climate system. The clan page is a local profile, not a real online clan service. Do not treat the companion selection as a combat AI companion yet.
