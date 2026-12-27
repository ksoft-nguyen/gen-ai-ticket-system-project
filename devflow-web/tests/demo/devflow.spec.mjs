import { test } from "@playwright/test";
import { runDemo } from "../../scripts/demo-flow.mjs";

const live = process.env.DEVFLOW_DEMO_LIVE === "1";
const project = process.env.COMPOSE_PROJECT_NAME || "devflow-video-ui";

for (const [scenario, title] of [
  ["copilot", "00 · Copilot tạo ticket, hoàn tất workflow và trả lời có nguồn"],
  [
    "support",
    live
      ? "01 · Phân tích ticket với OpenAI thật (có phí) và kiểm tra token"
      : "01 · Ticket thiếu dữ liệu và bổ sung thông tin (AI mock)",
  ],
  ["invalid", "02 · Từ chối quyền 91 ngày vượt giới hạn (422)"],
  ["security", "03 · Chặn người yêu cầu tự phê duyệt (403)"],
  ["success", "04 · Cấp quyền thành công, khởi động lại và kiểm tra retry"],
  [
    "full",
    live
      ? "05 · Demo trọn luồng với OpenAI thật (có phí)"
      : "05 · Demo trọn luồng từ ticket đến cấp quyền (AI mock)",
  ],
  ...(!live
    ? [
        [
          "workflow",
          "06 · Hoàn tất mọi bước và mở lại lịch sử workflow (AI mock)",
        ],
      ]
    : []),
]) {
  test(title, async ({ browser }) => {
    await runDemo({
      browser,
      project,
      scenario,
      live,
      step: (label, action) => test.step(label, action),
    });
  });
}
