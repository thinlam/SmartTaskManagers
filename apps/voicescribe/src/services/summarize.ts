import { InferenceClient, InferenceClientProviderApiError } from '@huggingface/inference';
import type { SummaryModelConfig } from '../config/summaryModels.js';
import type { LabeledSegment } from '../types/diarization.js';
import { SummaryError, type SummaryContent, type SummaryItem, type SummaryTask } from '../types/summary.js';

const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 2000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Maps a raw chat-completion error to a short, user-safe Vietnamese message — mirrors transcription.ts's toUserMessage. */
function toUserMessage(err: unknown): string {
  if (err instanceof InferenceClientProviderApiError) {
    const status = err.httpResponse.status;
    switch (status) {
      case 401:
        return 'Token Hugging Face không hợp lệ hoặc đã hết hạn.';
      case 403:
        return 'Model này yêu cầu chấp nhận điều khoản sử dụng trên Hugging Face trước khi dùng được (đăng nhập hf.co bằng tài khoản gắn với token, mở trang model, bấm chấp nhận).';
      case 404:
        return 'Không tìm thấy nhà cung cấp dịch vụ (provider) khả dụng cho model này lúc này.';
      case 429:
        return 'Đã vượt giới hạn số lượng yêu cầu, vui lòng thử lại sau.';
      case 500:
      case 502:
      case 503:
      case 504:
        return 'Lỗi từ máy chủ xử lý AI, vui lòng thử lại sau.';
      default:
        return `Lỗi không xác định từ máy chủ (mã ${status}).`;
    }
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return 'Yêu cầu bị timeout, vui lòng thử lại.';
  }
  return 'Đã xảy ra lỗi không xác định khi tạo tóm tắt.';
}

async function chatOnce(
  client: InferenceClient,
  model: string,
  messages: { role: string; content: string }[],
): Promise<string> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const output = await client.chatCompletion({
        model,
        messages,
        // Qwen3's "thinking" mode is on by default on some providers; this is the
        // documented Inference-Providers-compatible way to turn it off. If a
        // provider ignores it, stripThinkTags() below still removes any <think>
        // block before we try to parse JSON.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...({ chat_template_kwargs: { enable_thinking: false } } as any),
      });
      const content = output.choices[0]?.message.content;
      if (!content) throw new SummaryError('Model trả về nội dung trống.');
      return content;
    } catch (err) {
      if (err instanceof SummaryError) throw err;
      const retryable =
        err instanceof InferenceClientProviderApiError
          ? RETRYABLE_STATUSES.has(err.httpResponse.status)
          : err instanceof TypeError;
      if (retryable && attempt < MAX_RETRIES) {
        await sleep(RETRY_BASE_DELAY_MS * 2 ** attempt);
        continue;
      }
      throw new SummaryError(toUserMessage(err), err);
    }
  }
  throw new SummaryError('Đã xảy ra lỗi không xác định khi tạo tóm tắt.');
}

/** Strips a leading <think>...</think> block some reasoning models emit even when asked not to. */
function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/** Pulls the outermost {...} out of a response that may have extra prose around the JSON. */
function extractJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start, end + 1);
}

function isStringArray(value: unknown, max: number): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every((v) => typeof v === 'string');
}

function parseSummaryItems(value: unknown): SummaryItem[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const items: SummaryItem[] = [];
  for (const raw of value) {
    const item = raw as Partial<SummaryItem> | null;
    if (typeof item?.y !== 'string' || !item.y.trim()) return null;
    items.push({
      y: item.y,
      ...(typeof item.moc === 'string' && item.moc ? { moc: item.moc } : {}),
    });
  }
  return items;
}

function parseSummaryTasks(value: unknown): SummaryTask[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const tasks: SummaryTask[] = [];
  for (const raw of value) {
    const item = raw as Partial<SummaryTask> | null;
    if (typeof item?.viec !== 'string' || !item.viec.trim()) return null;
    tasks.push({
      viec: item.viec,
      ...(typeof item.nguoiPhuTrach === 'string' && item.nguoiPhuTrach
        ? { nguoiPhuTrach: item.nguoiPhuTrach }
        : {}),
      ...(typeof item.han === 'string' && item.han ? { han: item.han } : {}),
      ...(typeof item.ghiChu === 'string' && item.ghiChu ? { ghiChu: item.ghiChu } : {}),
    });
  }
  return tasks;
}

/** Validates a model's JSON response against the fixed schema — same spirit as recordingsRoutes.ts's parseSegments. */
export function parseSummaryContent(raw: string): SummaryContent | null {
  const jsonText = extractJsonObject(stripThinkTags(raw));
  if (!jsonText) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const obj = parsed as Partial<SummaryContent> | null;
  if (typeof obj?.tieuDe !== 'string' || !obj.tieuDe.trim()) return null;
  if (typeof obj.tomTat !== 'string' || !obj.tomTat.trim()) return null;
  const cacYChinh = parseSummaryItems(obj.cacYChinh);
  if (!cacYChinh) return null;
  const quyetDinh = isStringArray(obj.quyetDinh, 200) ? obj.quyetDinh : null;
  if (!quyetDinh) return null;
  const viecCanLam = parseSummaryTasks(obj.viecCanLam);
  if (!viecCanLam) return null;
  const vanDeConMo = isStringArray(obj.vanDeConMo, 200) ? obj.vanDeConMo : null;
  if (!vanDeConMo) return null;
  return { tieuDe: obj.tieuDe, tomTat: obj.tomTat, cacYChinh, quyetDinh, viecCanLam, vanDeConMo };
}

function transcriptTextOf(segments: LabeledSegment[], speakerNames: Record<string, string>): string {
  const clock = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };
  return segments
    .map((seg) => `${speakerNames[seg.speaker] ?? seg.speaker} [${clock(seg.start)}]: ${seg.text.trim()}`)
    .join('\n');
}

const SYSTEM_PROMPT = `Bạn là trợ lý tóm tắt cuộc họp. CHỈ dùng thông tin có trong bản chép lời được cung cấp — KHÔNG bịa ra người phụ trách, hạn chót hay quyết định không được nêu rõ trong văn bản. Mục nào không có thông tin thì để mảng rỗng hoặc ghi "Không đề cập". Trả lời DUY NHẤT bằng một đối tượng JSON đúng schema sau, không thêm chữ nào khác, không thêm \`\`\`:
{"tieuDe": string, "tomTat": string (3-6 câu), "cacYChinh": [{"y": string, "moc": string (tùy chọn, mốc thời gian dạng phút:giây nếu có)}], "quyetDinh": [string], "viecCanLam": [{"viec": string, "nguoiPhuTrach": string (tùy chọn), "han": string (tùy chọn), "ghiChu": string (tùy chọn)}], "vanDeConMo": [string]}`;

const RETRY_PROMPT_SUFFIX =
  '\n\nPhản hồi trước của bạn KHÔNG đúng định dạng JSON yêu cầu. Hãy trả lại ĐÚNG schema đã nêu, chỉ JSON, không có chữ nào khác.';

/** Summarizes a chunk of transcript text into plain prose (used when the full transcript must be split first). */
async function summarizeChunkToProse(
  client: InferenceClient,
  hfModel: string,
  chunkText: string,
): Promise<string> {
  const content = await chatOnce(client, hfModel, [
    {
      role: 'system',
      content:
        'Bạn tóm tắt một phần của bản chép lời cuộc họp thành văn xuôi ngắn gọn, giữ nguyên tên người nói và các quyết định/việc cần làm được nhắc tới. Chỉ dùng thông tin có trong văn bản, không bịa thêm.',
    },
    { role: 'user', content: chunkText },
  ]);
  return stripThinkTags(content);
}

function chunkTranscript(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const lines = text.split('\n');
  const chunks: string[] = [];
  let current = '';
  for (const line of lines) {
    if (current.length + line.length + 1 > maxChars && current) {
      chunks.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface SummarizeOptions {
  hfToken: string;
  model: SummaryModelConfig;
  segments: LabeledSegment[];
  speakerNames: Record<string, string>;
}

/**
 * Produces a validated SummaryContent from a recording's transcript. Text
 * longer than the model's maxInputChars is split into chunks, each
 * summarized to prose first, then the joined chunk summaries are sent
 * through one final JSON-producing pass — see the plan's "Văn bản dài" note.
 */
export async function summarizeTranscript(options: SummarizeOptions): Promise<SummaryContent> {
  const client = new InferenceClient(options.hfToken);
  const fullText = transcriptTextOf(options.segments, options.speakerNames);
  if (!fullText.trim()) {
    throw new SummaryError('Bản chép lời trống — không có nội dung để tóm tắt.');
  }

  const chunks = chunkTranscript(fullText, options.model.maxInputChars);
  const sourceText =
    chunks.length === 1
      ? fullText
      : (
          await Promise.all(chunks.map((chunk) => summarizeChunkToProse(client, options.model.hfModel, chunk)))
        ).join('\n\n');

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: sourceText },
  ];
  const firstRaw = await chatOnce(client, options.model.hfModel, messages);
  const first = parseSummaryContent(firstRaw);
  if (first) return first;

  const secondRaw = await chatOnce(client, options.model.hfModel, [
    ...messages,
    { role: 'assistant', content: firstRaw },
    { role: 'user', content: RETRY_PROMPT_SUFFIX },
  ]);
  const second = parseSummaryContent(secondRaw);
  if (second) return second;

  throw new SummaryError('Model trả về dữ liệu không đúng định dạng sau 2 lần thử.');
}
