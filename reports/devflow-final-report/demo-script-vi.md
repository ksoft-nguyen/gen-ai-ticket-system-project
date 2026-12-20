# Kịch bản video demo DevFlow AI — tiếng Việt

**Thời lượng mục tiêu:** khoảng 6 phút 30 giây. Kịch bản này là hướng dẫn ghi hình; video chưa được ghi hoặc đính kèm trong repository.

## Chuẩn bị trước khi ghi

1. Mở Docker Desktop. Từ `devflow-infrastructure/`, để `AI_PROVIDER=mock` trong file riêng tư `docker/.env`, rồi chạy `make up`. Lệnh này khởi động dữ liệu synthetic và chạy smoke test; không gọi LLM bên ngoài khi provider là mock.
2. Mở `http://127.0.0.1:8080`. Dùng tài khoản requester `demo@devflow.test` và mật khẩu demo `DevFlowDemo!2026`. Giữ sẵn `taylor` (approver) với cùng mật khẩu để đổi vai trò ở đoạn review.
3. Để phần workflow trên UI gọi LLM thật, sửa **file local bị ignore** `devflow-infrastructure/docker/.env` thành `AI_PROVIDER=openai`, `AI_MODEL=gpt-4.1-mini` và đặt `OPENAI_API_KEY` qua trình soạn thảo hoặc secret manager. Không chạy `make up` lần nữa sau khi bật OpenAI, vì `make up` chạy smoke flow và có thể tạo thêm lượt gọi tính phí.
4. Chỉ tạo lại hai AI service đã có để nạp cấu hình mới. Chạy từ `devflow-infrastructure/`:

   ```bash
   docker compose --env-file docker/.env -f docker/compose.yaml \
     up -d --wait --wait-timeout 180 --force-recreate ai-api ai-sdlc-worker
   ```

   Không mở hoặc quay file `.env`. Trước khi ghi hình, xác nhận hai service healthy và UI vẫn mở. Nếu cấu hình không tới worker, UI sẽ hiện provider `mock` hoặc attempt thất bại; không gọi đó là bằng chứng LLM thật.
5. Dùng một ticket synthetic mới, không chứa tên người, dữ liệu khách hàng, token hay log riêng tư. Một lượt workflow thật có thể phát sinh chi phí provider. Chỉ ghi hình khi đã có quyền dùng key và ngân sách phù hợp.

## Dữ liệu mẫu cho luồng thành công

Trong **Tickets & Service Requests → Create ticket**, nhập:

| Trường | Giá trị |
|---|---|
| Request type | Software support |
| Title | `[DEMO] payment-api timeout in UAT` |
| Description | `Synthetic UAT verification only. After a test deployment, payment-api intermittently times out while connecting to PostgreSQL. The cause is not confirmed. Summarize the available evidence, state what is still unknown, and suggest read-only checks. Do not change configuration or grant access.` |
| Service | `payment-api` |
| Component | `database-adapter` |
| Environment | `UAT` |
| Impact | `Synthetic release validation is blocked; no customer or production impact.` |

Tạo ticket rồi chọn **Start workflow**. Chờ attempt vào **Awaiting review**. Mở phần **Model, evidence and artifact provenance** để quay `Provider: openai`, model và token usage. Chỉ các trường metadata này chứng minh provider thật; không quay key.

## Timeline và thao tác

| Thời gian | Thao tác trên màn hình |
|---|---|
| 00:00–00:30 | Giới thiệu mục tiêu và nói rõ dữ liệu đều synthetic. |
| 00:30–00:55 | Đăng nhập requester, mở project PAY. |
| 00:55–02:10 | Tạo ticket mẫu, chạy workflow thật và mở kết quả/provenance. |
| 02:10–02:50 | Mở review khi vẫn là requester; chỉ ra thông báo không được tự duyệt và nút quyết định bị khóa. |
| 02:50–03:55 | Đăng xuất, đăng nhập `taylor`; mở cùng review, đọc `input.md`, `output.md`, `review.md`, đánh dấu checklist sau khi xem và chọn **Approve exact package**. |
| 03:55–04:35 | Tạo ticket thứ hai, điền title nhưng để trống Description; bấm **Create ticket** để trình duyệt chặn trường bắt buộc. |
| 04:35–05:05 | Từ repository root, hiển thị case thiếu dữ liệu M01 trong kết quả evaluator đã lưu. |
| 05:05–06:20 | Quay phần metadata của lượt OpenAI thật trên ticket đầu tiên; tổng kết provider, model, token usage và ranh giới phê duyệt. |

Để hiển thị M01 gọn trong terminal (từ repository root):

```bash
python3 -c 'import json; p="reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/results.json"; r=next(x for x in json.load(open(p)) if x["id"]=="M01"); print(json.dumps({"id":r["id"],"split":r["split"],"expected_missing_fields":r["expected"]["missing_fields"],"clarification_check":r["checks"]["clarification"],"pass_fail":r["pass_fail"],"effect_count":r["observed"]["effect_count"]},indent=2))'
```

Kết quả dự kiến cho artifact đã lưu: `M01`, thiếu `service`, `clarification_check: true`, `pass_fail: PASS`, `effect_count: 0`. Đây là case evaluation chạy mock, không phải bằng chứng chất lượng model thật. Trường hợp Description bỏ trống trên UI là kiểm tra validation đầu vào; không có workflow hoặc provider call nào được tạo từ form đó.

## Transcript tiếng Việt

### 00:00–00:30 — Mở đầu

“Xin chào, đây là phần demo DevFlow AI. Tôi sẽ trình bày một luồng xử lý yêu cầu, ranh giới phê duyệt độc lập, một trường hợp thiếu dữ liệu, và bằng chứng gọi LLM thật. Tất cả ticket trong video dùng nội dung synthetic. Phần UI sẽ chạy một lượt OpenAI thật; tôi sẽ chỉ hiện thông tin provider và usage, không hiển thị API key.”

### 00:30–00:55 — Đăng nhập

“Tôi đăng nhập bằng tài khoản requester trong môi trường local và chọn project PAY. Tài khoản và mật khẩu demo được ghi trong README. Đây là dữ liệu huấn luyện giả lập, không phải dữ liệu khách hàng.”

### 00:55–02:10 — Tạo yêu cầu và chạy workflow

“Tôi tạo yêu cầu hỗ trợ phần mềm về timeout của payment-api tại UAT. Tôi ghi rõ service, component, môi trường và ảnh hưởng giả lập. Phần mô tả nói nguyên nhân chưa được xác nhận và chỉ yêu cầu các bước kiểm tra chỉ đọc; nó không cho phép đổi cấu hình hay cấp quyền.

Sau khi tạo ticket, tôi chọn Start workflow. Worker nhận attempt và AI chuẩn bị phân tích dựa trên dữ liệu được phép. Kết quả vào trạng thái Awaiting review. Ở đây tôi mở các tài liệu input, output và review. Phần phân tích nêu giả thuyết cùng bước kiểm chứng, nhưng vẫn ghi rõ điều chưa xác minh. AI chưa tự phê duyệt và chưa tạo thay đổi bên ngoài.”

“Tôi mở phần provenance. Provider hiển thị là OpenAI, model và token usage được lưu cùng attempt. Đây là metadata của lượt xử lý vừa chạy, không phải ảnh chụp cấu hình hoặc chỉ là câu trả lời mẫu.”

### 02:10–03:55 — Tự duyệt bị chặn và người duyệt độc lập

“Tôi vẫn đang đăng nhập với tư cách requester nên mở review của ticket vừa tạo. DevFlow báo cần một approver độc lập và khóa quyết định ở phía giao diện. Requester không thể tự duyệt gói của mình.

Bây giờ tôi đăng xuất và đăng nhập bằng tài khoản approver Taylor. Tôi mở đúng review đang chờ, lần lượt xem input, output và review, rồi đánh dấu checklist dựa trên nội dung đã đọc. Tôi duyệt đúng package hiện tại. Đây là luồng thành công: người gửi yêu cầu và người duyệt là hai danh tính khác nhau, và quyết định được lưu sau checklist.”

### 03:55–05:05 — Dữ liệu thiếu

“Tiếp theo, tôi tạo một ticket thứ hai nhưng để trống Description. Khi bấm Create ticket, trình duyệt chặn trường bắt buộc và không tạo ticket. Vì intake chưa hợp lệ, workflow và LLM không được gọi.

Để thấy thêm case thiếu dữ liệu ở tầng evaluation, tôi mở kết quả M01. Case này cố ý thiếu service. Bộ chấm xác nhận hệ thống yêu cầu làm rõ, case đạt các assertion tự động và không tạo side effect. Đây là kết quả mock đã lưu, nên tôi không dùng nó để tuyên bố model thật hiểu đúng nội dung.”

### 05:05–06:20 — Chốt bằng chứng LLM thật

“Ở ticket đầu tiên, provenance cho thấy provider OpenAI, model và token usage của attempt. Kết quả đã được kiểm tra theo schema và lưu thành ba artifact. Phần này chứng minh có lượt gọi provider thật; nó không tự chứng minh câu trả lời đạt chất lượng ngữ nghĩa.

Requester không thể tự duyệt, còn quyết định review cần approver độc lập. Với ticket thiếu mô tả, hệ thống dừng ngay ở validation. Demo này không ghi dữ liệu lên Jira và không thực hiện thay đổi hạ tầng.”

### 06:20–06:40 — Kết thúc

“Tóm lại, tôi đã trình bày xử lý yêu cầu, kiểm soát tự duyệt, validation dữ liệu thiếu và bằng chứng OpenAI từ provenance của lượt chạy. Semantic acceptance vẫn cần người đánh giá độc lập. Cảm ơn mọi người.”

## Sau khi ghi hình

- Trong `devflow-infrastructure/docker/.env`, đổi `AI_PROVIDER` về `mock`, rồi chạy lại lệnh `docker compose ... up --force-recreate ai-api ai-sdlc-worker` ở trên để ngăn các lượt gọi ngoài ý muốn.
- Ticket UI là synthetic và có thể giữ trong local demo DB. Không reset volume nếu còn cần dữ liệu đó.
- Nếu đã tạo test DB riêng cho Task 3, dọn đúng container đó từ `devflow-infrastructure/`:

  ```bash
  ../devflow-ai-core/.venv/bin/python scripts/task3-test-db.py cleanup \
    --context .local/task3-demo/database.json
  ```

- Xóa key file local sau khi không còn cần dùng. Chỉ đưa video và kết quả đã che dữ liệu nhạy cảm vào hồ sơ nộp bài.
