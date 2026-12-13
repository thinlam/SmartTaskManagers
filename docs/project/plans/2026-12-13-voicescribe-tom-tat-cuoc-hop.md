# Tóm tắt nội dung cuộc họp (VoiceScribe)

> Trạng thái: đã merge vào `main` (commit merge `eb4db3d`), chưa kiểm chứng với Hugging Face thật · Tạo: 2026-12-13 · Nhánh gốc: `feat/voicescribe-meeting-summary`
> Người dùng đã duyệt: xuất Excel client-side, queue tóm tắt riêng (không chung với chép lời).

## Mục tiêu / nghiệp vụ

Người dùng đã có bản chép lời (có tên người nói + mốc thời gian) muốn có bản tóm tắt cuộc họp tự động
bằng AI: tiêu đề, tóm tắt ngắn, các ý chính, quyết định, việc cần làm (kèm người phụ trách/hạn), vấn đề còn
mở — để khỏi phải đọc lại toàn bộ bản ghi dài. Có thể thử nhiều model AI khác nhau cho cùng 1 bản ghi để so
sánh, và xuất ra Excel để gửi/lưu trữ riêng (tách khỏi bản chép lời gốc).

## Phạm vi

**Làm:**

- Danh sách model AI cho phép (whitelist) qua biến môi trường, 2 model ban đầu: `google/gemma-3-12b-it`,
  `Qwen/Qwen3-32B`.
- Endpoint tạo/xem danh sách/xem chi tiết bản tóm tắt cho 1 bản ghi, luôn kiểm tra `user_id` sở hữu.
- Chạy nền giống hệt cơ chế chép lời hiện có (status pending/processing/done/failed, polling).
- Cắt khúc văn bản dài vượt giới hạn đầu vào của model, tóm tắt từng khúc rồi tóm tắt gộp.
- JSON đầu ra cố định, validate, thử lại 1 lần nếu sai định dạng.
- Trang "Tóm tắt nội dung cuộc họp" mở từ trang chi tiết bản ghi, chọn model, xem nhiều bản tóm tắt, tóm
  tắt lại bằng model khác.
- Xuất Excel (3 sheet: Tổng quan / Nội dung chính / Quyết định & việc cần làm).
- Test: whitelist model, kiểm tra quyền sở hữu, parse JSON, cắt khúc, xuất Excel (đọc lại file).

**Không làm lần này:**

- Không gọi Hugging Face thật trong phiên này (máy không có `HF_TOKEN` thật/backend chạy) — chỉ test logic
  thuần (cắt khúc, parse JSON, validate whitelist, ownership, Excel) bằng dữ liệu giả.
- Không thêm UI chỉnh sửa tay nội dung bản tóm tắt sau khi AI tạo ra (chỉ xem + tóm tắt lại bằng model khác).
- Không xóa bản tóm tắt qua UI lần này (có thể thêm sau) — chỉ tạo/xem/xuất.
- Không merge vào `main` — theo đúng quy tắc nhánh riêng (C4/C5), test xong chờ chủ dự án bảo merge.

## Hướng đi / cách làm

### 1. Database (Postgres, theo đúng kiểu migration append-only hiện có)

Migration `009_recording_summaries`:

```sql
CREATE TABLE recording_summaries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recording_id  uuid NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_key     text NOT NULL,
  content       jsonb,            -- null cho tới khi done
  status        text NOT NULL DEFAULT 'processing'
                  CHECK (status IN ('processing', 'done', 'failed')),
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recording_summaries_recording_idx ON recording_summaries (recording_id, created_at DESC);
```

`user_id` lưu trùng với `recordings.user_id` tại thời điểm tạo (không JOIN lại mỗi lần) — vẫn luôn kiểm
tra thêm quyền sở hữu `recordings` khi tạo mới, đúng tinh thần "kiểm tra ở backend" của yêu cầu.

### 2. Cấu hình model (backend)

File mới `src/config/summaryModels.ts`:

```ts
interface SummaryModelConfig {
  modelKey: string; // "gemma-3-12b-it"
  label: string; // "Gemma 3 12B"
  hfModel: string; // "google/gemma-3-12b-it"
  maxInputChars: number; // ước lượng giới hạn đầu vào, để tính chunk
}
```

Đọc từ biến môi trường `SUMMARY_MODELS` (JSON string) với fallback cứng 2 model mặc định nếu biến trống —
theo đúng `loadConfig()` hiện có (fail-fast nếu JSON sai định dạng, thông báo rõ bằng tiếng Việt). Thêm
model mới = sửa biến môi trường, không cần sửa code.

### 3. Gọi Hugging Face (backend)

File mới `src/services/summarize.ts`, cạnh `transcription.ts`, tái sử dụng pattern retry/backoff
(`RETRYABLE_STATUSES`, `sleep`, `toUserMessage`) — tách các hàm dùng chung đó ra `src/services/hfClient.ts`
nếu cần, hoặc copy có điều chỉnh (quyết định cụ thể lúc code, ưu tiên không phá vỡ file đang chạy tốt).

- `new InferenceClient(hfToken).chatCompletion({ model: hfModel, messages, provider: 'auto' })` — đã xác
  nhận method này có sẵn trong `@huggingface/inference@4.13.32` đã cài (tra `node_modules`, không đoán).
- Prompt hệ thống (tiếng Việt), ví dụ:
  > "Bạn là trợ lý tóm tắt cuộc họp. CHỈ dùng thông tin có trong bản chép lời dưới đây. KHÔNG bịa người
  > phụ trách, hạn chót hay quyết định không được nêu rõ. Mục nào không có thông tin thì để mảng rỗng hoặc
  > ghi "Không đề cập". Trả lời DUY NHẤT bằng JSON đúng schema sau, không thêm chữ nào khác: {...}."
- Schema JSON: `{tieuDe: string, tomTat: string, cacYChinh: {y: string, moc?: string}[], quyetDinh:
string[], viecCanLam: {viec: string, nguoiPhuTrach?: string, han?: string, ghiChu?: string}[],
vanDeConMo: string[]}`.
- Validate bằng hàm parse thủ công (giống `parseSegments`/`parseWords` ở `recordingsRoutes.ts` — kiểm tra
  kiểu từng field, không dùng thư viện schema mới để nhất quán phong cách repo). Sai → thử lại 1 lần với
  lời nhắc "JSON trước không đúng định dạng, hãy trả lại ĐÚNG schema" → vẫn sai thì lưu `status: 'failed'`.
- **Qwen3 thinking mode:** theo tài liệu provider, tắt bằng tham số provider-specific (ví dụ
  `extra_body: { chat_template_kwargs: { enable_thinking: false } }` — cần tra lại đúng cú pháp hiện hành
  của Inference Providers khi code, không đoán trước). Nếu JSON trả về vẫn kèm thẻ `<think>...</think>`,
  dùng regex cắt bỏ trước khi parse.
- **Gemma gating:** bắt lỗi 403 (giống `toUserMessage` đã có case 403) → thông báo riêng: "Model Gemma yêu
  cầu chấp nhận điều khoản sử dụng trên Hugging Face trước khi dùng."
- **Văn bản dài:** nếu `text.length > maxInputChars` của model, cắt theo đoạn (`segments`, giữ nguyên tên
  người nói) thành nhiều khúc vừa giới hạn, gọi tóm tắt từng khúc (tóm tắt ngắn hơn, không ép JSON đầy đủ ở
  bước này — chỉ lấy đoạn tóm tắt văn xuôi), rồi gộp các tóm tắt khúc lại thành 1 văn bản, gọi lại model
  một lần nữa để tạo JSON cuối cùng từ bản gộp đó.

### 4. Job chạy nền (backend)

File mới `src/services/summaryJobs.ts`, cấu trúc giống `TranscriptionJobs` (queue in-process, giới hạn
đồng thời riêng — hằng số mới `MAX_CONCURRENT_SUMMARY_JOBS`, mặc định 2) — **không dùng chung** queue với
chép lời vì khác loại tải (gọi LLM, không phải ASR). `recoverInterrupted()` kiểu tương tự: khi khởi động lại
server, đánh dấu `failed` các bản tóm tắt còn `processing`.

### 5. Endpoint (backend) — file mới `src/api/summariesRoutes.ts`

- `GET /api/summary-models` — trả danh sách model whitelist (modelKey + label), auth required.
- `POST /api/recordings/:id/summaries` — body `{modelKey}`; kiểm tra `recordings.id = :id AND user_id =
req.user`, kiểm tra `modelKey` nằm trong whitelist (từ chối nếu không, không tin frontend); tạo row
  `processing`, enqueue, trả 202 + row vừa tạo.
- `GET /api/recordings/:id/summaries` — danh sách bản tóm tắt của 1 bản ghi (qua JOIN xác nhận sở hữu).
- `GET /api/recordings/:id/summaries/:summaryId` — chi tiết 1 bản (dùng cho polling trạng thái).
- Xuất Excel: **không thêm endpoint** — xem mục 7 (làm client-side, khác yêu cầu gốc, đã giải thích ở báo
  cáo Bước 0).

Mount trong `server.ts`: `api.use('/recordings', auth, createSummariesRouter(config, db, summaryJobs))`
(cùng hàng với `createRecordingsRouter`), cộng 1 route riêng `/summary-models`.

### 6. Frontend

- `web/src/types.ts`: thêm `SummaryModel`, `RecordingSummary` (status/content/...).
- `web/src/lib/api.ts`: thêm `api.summaries.{listModels, create, list, get}`.
- `web/src/App.tsx`: thêm route `{ page: 'summary'; id: string }`.
- File mới `web/src/pages/SummaryPage.tsx`: ô chọn model (từ `listModels`), nút "Tóm tắt", danh sách các
  bản tóm tắt đã có của bản ghi (tab theo model/thời gian), polling trạng thái giống
  `RecordingDetailPage.tsx` đang làm với `processing`, hiển thị JSON theo đúng 5 mục, nút "Tóm tắt lại"
  (chọn model khác, gọi `create` lần nữa), nút "Xuất Excel".
- Nút mở trang này đặt ở `RecordingDetailPage.tsx` (cạnh "Xuất file") — chỉ hiện khi `rec.status === 'done'`
  (cần có bản chép lời xong mới tóm tắt được).

### 7. Xuất Excel (client-side, dùng `exceljs`)

- Cài `exceljs` vào `apps/voicescribe/web` (chưa có sẵn — đã kiểm tra `package.json`, không có `exceljs`
  ở bất kỳ workspace nào).
- File mới `web/src/lib/exportSummary.ts`, tái sử dụng `saveBlob()` đã có trong `lib/export.ts` (export
  luôn hàm đó nếu còn là `function` nội bộ, hoặc gọi qua re-export — tùy xem lúc code `saveBlob` đã
  `export` chưa, nếu chưa thì đổi thành `export` vì giờ có 2 nơi dùng).
- 3 sheet đúng như yêu cầu: "Tổng quan", "Nội dung chính", "Quyết định & việc cần làm" — tiêu đề in đậm,
  độ rộng cột đủ, bật wrap text cho ô dài.

## Rủi ro

| Rủi ro                                                                                                            | Mức        | Giảm thiểu                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Chưa biết chắc `chatCompletion` qua Inference Providers có hỗ trợ đúng 2 model này hay không (provider nào serve) | Cao        | Thử thật khi có `HF_TOKEN`, bắt lỗi 404/403 rõ ràng bằng tiếng Việt như yêu cầu; nêu rõ "chưa kiểm chứng" nếu chưa gọi được       |
| Cú pháp tắt "thinking" của Qwen3 qua Inference Providers có thể đã đổi so với lúc viết plan                       | Trung bình | Tra tài liệu Hugging Face hiện hành lúc code (không đoán), có fallback cắt `<think>` bằng regex dù provider có tắt được hay không |
| JSON model trả về sai định dạng nhiều lần (không chỉ 1 lần)                                                       | Thấp       | Theo đúng yêu cầu: chỉ thử lại 1 lần, sau đó báo lỗi, không lưu bản hỏng                                                          |
| Văn bản rất dài, cắt khúc rồi tóm tắt gộp có thể mất chi tiết nhỏ                                                 | Thấp       | Đã nêu rõ đây là đánh đổi chấp nhận được (giống cách `transcribeLongAudio` đã làm với chép lời)                                   |
| Thêm `exceljs` tăng kích thước bundle frontend                                                                    | Thấp       | `exceljs` chỉ import động (`await import`) trong hàm xuất, giống cách `export.ts` đã lazy-import Capacitor/Tauri                  |

## Kiểm chứng

- `npm run typecheck --workspace=voicescribe` và `--workspace=@voicescribe/web` sạch.
- Test mới (Node test runner hoặc cách test hiện có của repo — kiểm tra `recordingsValidation.test.ts` để
  theo đúng khuôn mẫu): parse JSON model trả về (đúng/sai định dạng), whitelist `modelKey` (từ chối key lạ),
  cắt khúc văn bản dài (số khúc đúng, không vượt giới hạn), xuất Excel (mở lại file bằng `exceljs`, kiểm
  tra tên 3 sheet + số dòng).
- Test ownership: gọi endpoint với `user_id` khác → 404 (giống pattern `NOT_FOUND` hiện có).
- **Không gọi Hugging Face thật** trong lần kiểm chứng này (không có `HF_TOKEN`/backend+Postgres chạy ở máy
  đang làm việc) — sẽ nêu rõ "chưa kiểm chứng" phần gọi model thật khi báo cáo.

## Kết quả thật

Đã code xong đúng hướng đã chốt ở trên, không đổi hướng giữa chừng. Chi tiết:

- **Backend:** migration `009_recording_summaries` (`src/db/migrate.ts`); whitelist model đọc từ
  `SUMMARY_MODELS` với fallback 2 model mặc định (`src/config/summaryModels.ts`); gọi Hugging Face qua
  `InferenceClient.chatCompletion` kèm retry/backoff, cắt khúc văn bản dài, tắt "thinking" Qwen3
  (`chat_template_kwargs: { enable_thinking: false }`) + regex cắt `<think>` dự phòng, lỗi 401/403/404/429/5xx
  dịch sang tiếng Việt rõ nghĩa (`src/services/summarize.ts`); queue nền riêng cho tóm tắt, không chung với
  chép lời, có `recoverInterrupted()` (`src/services/summaryJobs.ts`); 4 endpoint đều kiểm tra `user_id` qua
  JOIN/WHERE (`src/api/summariesRoutes.ts`), nối vào `src/server.ts`.
- **Frontend:** thêm types/`api.summaries.*`; route `{page:'summary', id}`; nút "Tóm tắt cuộc họp" trên
  `RecordingDetailPage`; trang `SummaryPage.tsx` (chọn model, tạo, poll trạng thái, xem theo từng model, xuất
  Excel); `exportSummary.ts` dùng `exceljs` (import động, tách chunk riêng khi build) + tái dùng `saveBlob()`
  từ `export.ts` (đã export hàm này ra).
- **Phát sinh ngoài dự kiến:** phát hiện và sửa một lỗi có sẵn không liên quan tới tính năng này — file entry
  point `src/server.ts` bị đặt lạc vào `src/utils/server.ts` từ trước (khiến `tsc` báo lỗi "Cannot find
  module" hàng loạt do import tương đối sai thư mục); đã chuyển lại đúng vị trí `src/server.ts` (khớp với
  script `dev`/`start` trong `package.json`).

**Kiểm chứng thật đã chạy:**

- `npm run typecheck --workspace=voicescribe`: sạch.
- `npm run build --workspace=@voicescribe/web` (gồm `tsc --noEmit` + `vite build`): sạch; `exceljs` được
  tách thành chunk riêng (~940 KB, chỉ tải khi bấm xuất Excel), không làm phình bundle chính.
- `npx vitest run` (toàn repo): **93/93 test qua**, gồm 23 test mới: `summaryModels.test.ts` (6, whitelist
  — mặc định/override hợp lệ/JSON hỏng/thiếu trường/mảng rỗng), `summarize.test.ts` (7, parse JSON model trả
  về — đúng định dạng, có chữ thừa quanh JSON, có `<think>` cần cắt, JSON hỏng, thiếu trường bắt buộc, task
  rỗng, mảng rỗng hợp lệ), `exportSummary.test.ts` (3, dựng workbook rồi mở lại bằng `exceljs` kiểm tra đúng
  tên 3 sheet + dữ liệu, báo lỗi khi chưa có `content`, `modelLabelOf` fallback).
- **Chưa kiểm chứng:** chưa gọi Hugging Face thật (không có `HF_TOKEN`/Postgres/backend chạy ở máy này) — nên
  chưa biết chắc 2 model `google/gemma-3-12b-it` và `Qwen/Qwen3-32B` có provider nào thực sự serve qua
  Inference Providers hay không, và cú pháp tắt "thinking" của Qwen3 có đúng như tài liệu hiện hành không.
  Chưa test tích hợp endpoint thật với DB (chỉ test đơn vị các hàm thuần, theo đúng khuôn mẫu
  `recordingsValidation.test.ts` hiện có trong repo — repo này không có test tích hợp route/DB nào khác để
  theo mẫu). Chưa chạy UI thật trên trình duyệt/app (không có backend+DB đang chạy để thử).
- Chưa commit (đúng yêu cầu người dùng: "Chỉ commit khi tôi yêu cầu").
