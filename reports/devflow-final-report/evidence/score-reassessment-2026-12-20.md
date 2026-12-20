# DevFlow — Tự đánh giá Đề 03

**80/100** là điểm tự đánh giá ước tính tại ngày 20/12/2026, theo sáu trọng số ở trang 11 của đề. Giảng viên quyết định điểm chính thức. [Báo cáo 12 trang](../DevFlow_Bao_cao_do_an.pdf) đối chiếu các yêu cầu ở trang 7 và giải thích cách chấm ở trang 11. Phiên bản mã nguồn được rà soát là `2e019b3`.

| Tiêu chí | Tối đa | Tự chấm | Căn cứ và phần thiếu |
| --- | ---: | ---: | --- |
| Bài toán và dữ liệu | 10 | **8** | [Workspace](../../../devflow-data-platform/datasets/synthetic/v12-wireframe/) có 60 ticket thuộc ba loại và 13 tài liệu, trong đó ba mục mang nhãn Policy. [Danh mục](../../../devflow-data-platform/datasets/synthetic/service-requests-v1/catalog.json) có sáu tài khoản, hai ứng dụng và hai thiết bị mẫu. [12 bản ghi chính sách nền](../../../devflow-data-platform/datasets/synthetic/knowledge-documents/articles.jsonl) chỉ có ba nội dung khác nhau. |
| Chức năng nghiệp vụ | 25 | **20** | [Bằng chứng trình duyệt](../../../devflow-infrastructure/docs/evidence/task3-browser-actions.json) ghi một quyền và một thiết bị đã cấp. [Business](../../../devflow-business-platform/src/workspace/workspace.service.ts) có luồng hỏi bổ sung nhưng đặt hạn mặc định sau 24 giờ. Thiếu quy tắc ưu tiên/SLA và bằng chứng trọn luồng tới khi đóng ticket. [TKT-08](../../../devflow-web/docs/e2e/README.md) còn thiếu kịch bản khởi tạo. |
| Thiết kế và chất lượng AI | 20 | **15** | [Một lượt OpenAI](../../../devflow-infrastructure/docs/evidence/task3-live-llm.json) đã qua kiểm tra cấu trúc và căn cứ. [Worker](../../../devflow-ai-core/app/sdlc/workflow_runner.py) gọi bốn công cụ đọc theo thứ tự cố định. Tạo nháp hành động và phân công thuộc API nghiệp vụ. Còn thiếu đánh giá độc lập chất lượng đầu ra với LLM thật. |
| An toàn và độ tin cậy | 20 | **18** | [Kiểm quyền](../../../devflow-business-platform/src/workspace/authorization.ts) và [kiểm tra phiên bản cấp phát](../../../devflow-business-platform/src/workspace/request-actions.ts) có bằng chứng qua 5/5 ca bảo mật, 5/5 ca phục hồi đã lưu. Chưa xác nhận lại chuỗi bổ sung, chặn duyệt cũ, khởi động lại và thử lại trên bản hiện tại. |
| Kiểm thử và đo lường | 15 | **12** | Có kết quả từng ca, đối chứng và độ trễ. Phiên bản Business đã đổi, định dạng xuống dòng CSV ảnh hưởng việc chạy lại, chưa có token và chi phí cả bộ với LLM thật. |
| Bàn giao và bảo vệ | 10 | **7** | [README](../../../README.md) có cấu hình, lệnh chạy, dữ liệu mẫu và cách đặt lại. [Compose](make-up-2026-12-20.json) đã chạy với mô hình giả lập. Chưa tìm thấy video 5–8 phút và xác nhận phần kế thừa, phần tự làm, công cụ AI và trách nhiệm từng thành viên. |
| **Tổng** | **100** | **80** | **8 + 20 + 15 + 18 + 12 + 7 = 80** |

## Phạm vi bằng chứng

- [Tổng hợp](task3-v1-run-2026-12-20-002/summary.json) và [kết quả từng ca](task3-v1-run-2026-12-20-002/results.json) ghi 40/40 với mô hình giả lập trên Business HTTP và PostgreSQL thật. Có 10 ca tinh chỉnh và 30 ca độc lập, gồm 20 chức năng, 5 bảo mật, 5 phục hồi. Độ trễ p50/p95 trên cả bộ là 885,21/1.261,15 ms.
- Trên 20 ca chức năng độc lập, cả hai phương án khớp 20/20 loại và 57/57 giá trị trường. Chênh lệch 16/20 và 20/20 đến từ D02–D05. [Bộ chấm](../../../devflow-ai-core/tests/evaluation/task3_evaluation.py) loại ứng viên trùng khỏi đối chứng và đánh trượt điều kiện này khi cần ID liên quan.
- M01–M05 ghi ticket ở WAITING_REVIEW. Mã hiện tại đặt NEED_INFO khi báo cáo nêu trường thiếu. Mã băm nguồn của AI Core và bộ chấm khớp bản ghi. Mã băm Business src khác. Lần chạy trước chưa chứng minh toàn bộ luồng bổ sung của phiên bản hiện tại.
- [Bộ đề](../../../devflow-data-platform/datasets/evaluation/task3-v1/) và [hồ sơ lần chạy](task3-v1-run-2026-12-20-002/) dùng mã băm theo byte. Bản Git lưu cases.csv, results.csv và manual-review.csv theo LF. Mã băm khớp khi khôi phục CRLF trên bản sao. Cần xử lý khác biệt này trước khi chạy lại bộ chấm hoặc nhập điểm thủ công. JSON và nhật ký JSONL khớp trực tiếp.
- Lượt gọi thật riêng dùng 2.540 token vào và 1.400 token ra, mất 20,24 giây và đạt WAITING_REVIEW. Chi phí ước tính 0,003256 USD theo [giá GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini) với đầu vào không dùng bộ nhớ đệm. Chưa có hóa đơn đối soát. Chất lượng ngữ nghĩa vẫn là `NOT_MEASURED`, trạng thái `release_ready=false`.

Đề xuất nghiệm thu còn yêu cầu demo đầu cuối dùng LLM thật và giảng viên chạy lại được, bên cạnh ngưỡng 60/100, ít nhất 80% chức năng độc lập và toàn bộ ca bảo mật, lỗi trọng yếu đạt. Các kết quả trên lấy từ hồ sơ đã lưu. Đợt rà soát tài liệu này không chạy lại ứng dụng.
