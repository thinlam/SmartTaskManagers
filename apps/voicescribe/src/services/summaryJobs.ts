import type { AppConfig } from '../config/env.js';
import type { SummaryModelConfig } from '../config/summaryModels.js';
import type { Db } from '../db/pool.js';
import type { LabeledSegment } from '../types/diarization.js';
import { SummaryError } from '../types/summary.js';
import { summarizeTranscript } from './summarize.js';

export interface SummaryJob {
  summaryId: string;
  model: SummaryModelConfig;
  segments: LabeledSegment[];
  speakerNames: Record<string, string>;
}

/**
 * In-process background queue for AI summarization — separate from
 * TranscriptionJobs (see the plan's decision) because it calls a chat model
 * rather than the ASR pipeline and must not wait behind transcription work.
 * Jobs do not survive a restart; recoverInterrupted() marks any left
 * "processing" as failed so they never hang forever.
 */
export class SummaryJobs {
  private readonly queue: SummaryJob[] = [];
  private active = 0;

  constructor(
    private readonly config: AppConfig,
    private readonly db: Db,
  ) {}

  async recoverInterrupted(): Promise<void> {
    const { rowCount } = await this.db.query(
      `UPDATE recording_summaries
          SET status = 'failed', error = 'Máy chủ khởi động lại khi đang tóm tắt. Vui lòng tóm tắt lại.'
        WHERE status = 'processing'`,
    );
    if (rowCount) console.warn(`[summaryJobs] marked ${rowCount} interrupted summary(ies) as failed`);
  }

  enqueue(job: SummaryJob): void {
    this.queue.push(job);
    this.pump();
  }

  private pump(): void {
    while (this.active < this.config.maxConcurrentSummaryJobs) {
      const job = this.queue.shift();
      if (!job) return;
      this.active++;
      void this.run(job).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async run(job: SummaryJob): Promise<void> {
    try {
      const content = await summarizeTranscript({
        hfToken: this.config.hfToken,
        model: job.model,
        segments: job.segments,
        speakerNames: job.speakerNames,
      });
      await this.db.query(
        `UPDATE recording_summaries SET status = 'done', content = $2, error = NULL WHERE id = $1`,
        [job.summaryId, JSON.stringify(content)],
      );
    } catch (err) {
      const message =
        err instanceof SummaryError ? err.message : 'Đã xảy ra lỗi không xác định khi tạo tóm tắt.';
      console.error(
        `[summaryJobs] summary ${job.summaryId} failed:`,
        err instanceof SummaryError ? (err.cause_ ?? err.message) : err,
      );
      await this.db
        .query(`UPDATE recording_summaries SET status = 'failed', error = $2 WHERE id = $1`, [
          job.summaryId,
          message,
        ])
        .catch((e: unknown) => console.error('[summaryJobs] could not record failure:', e));
    }
  }
}
