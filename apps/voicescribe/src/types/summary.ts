/** The fixed JSON shape every meeting summary is validated against — see services/summarize.ts. */
export interface SummaryItem {
  y: string;
  moc?: string;
}

export interface SummaryTask {
  viec: string;
  nguoiPhuTrach?: string;
  han?: string;
  ghiChu?: string;
}

export interface SummaryContent {
  tieuDe: string;
  tomTat: string;
  cacYChinh: SummaryItem[];
  quyetDinh: string[];
  viecCanLam: SummaryTask[];
  vanDeConMo: string[];
}

export type SummaryStatus = 'processing' | 'done' | 'failed';

/**
 * A summarization failure already translated into a message safe to show a
 * user, plus the original cause for logging — mirrors
 * types/transcription.ts's TranscriptionError.
 */
export class SummaryError extends Error {
  constructor(
    message: string,
    readonly cause_?: unknown,
  ) {
    super(message);
    this.name = 'SummaryError';
  }
}
