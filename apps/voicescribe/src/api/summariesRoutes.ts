import { Router } from 'express';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/pool.js';
import { userIdOf } from '../auth/middleware.js';
import type { SummaryJobs } from '../services/summaryJobs.js';
import type { LabeledSegment } from '../types/diarization.js';
import type { SummaryContent, SummaryStatus } from '../types/summary.js';
import { isUuid } from '../utils/validation.js';

const NOT_FOUND = { error: 'Không tìm thấy bản ghi.' };

interface SummaryRow {
  id: string;
  recording_id: string;
  model_key: string;
  content: SummaryContent | null;
  status: SummaryStatus;
  error: string | null;
  created_at: Date;
}

function toSummaryDto(r: SummaryRow) {
  return {
    id: r.id,
    recordingId: r.recording_id,
    modelKey: r.model_key,
    content: r.content,
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
  };
}

/** Public (auth-required, not recording-scoped): the model whitelist the frontend may choose from. */
export function createSummaryModelsRouter(config: AppConfig): Router {
  const router = Router();
  router.get('/summary-models', (_req, res) => {
    res.json(config.summaryModels.map((m) => ({ modelKey: m.modelKey, label: m.label })));
  });
  return router;
}

/** Mounted at /api/recordings — every route below re-checks the recording's ownership, never trusting :id alone. */
export function createSummariesRouter(config: AppConfig, db: Db, jobs: SummaryJobs): Router {
  const router = Router();

  router.post('/:id/summaries', async (req, res) => {
    const recordingId = req.params.id;
    const userId = userIdOf(res);
    if (!isUuid(recordingId)) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    const modelKey = typeof req.body.modelKey === 'string' ? req.body.modelKey : '';
    const model = config.summaryModels.find((m) => m.modelKey === modelKey);
    if (!model) {
      res.status(400).json({ error: 'Model không hợp lệ.' });
      return;
    }

    const { rows } = await db.query<{
      segments: LabeledSegment[];
      speaker_names: Record<string, string>;
      status: string;
    }>('SELECT segments, speaker_names, status FROM recordings WHERE id = $1 AND user_id = $2', [
      recordingId,
      userId,
    ]);
    const recording = rows[0];
    if (!recording) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    if (recording.status !== 'done') {
      res.status(400).json({ error: 'Bản ghi chưa chép lời xong, chưa thể tóm tắt.' });
      return;
    }

    const created = await db.query<SummaryRow>(
      `INSERT INTO recording_summaries (recording_id, user_id, model_key, status)
       VALUES ($1, $2, $3, 'processing')
       RETURNING id, recording_id, model_key, content, status, error, created_at`,
      [recordingId, userId, modelKey],
    );
    const row = created.rows[0]!;
    jobs.enqueue({
      summaryId: row.id,
      model,
      segments: recording.segments,
      speakerNames: recording.speaker_names,
    });
    res.status(202).json(toSummaryDto(row));
  });

  router.get('/:id/summaries', async (req, res) => {
    const recordingId = req.params.id;
    if (!isUuid(recordingId)) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    const { rows } = await db.query<SummaryRow>(
      `SELECT s.id, s.recording_id, s.model_key, s.content, s.status, s.error, s.created_at
         FROM recording_summaries s
         JOIN recordings r ON r.id = s.recording_id
        WHERE s.recording_id = $1 AND r.user_id = $2
        ORDER BY s.created_at DESC`,
      [recordingId, userIdOf(res)],
    );
    res.json(rows.map(toSummaryDto));
  });

  router.get('/:id/summaries/:summaryId', async (req, res) => {
    const { id: recordingId, summaryId } = req.params;
    if (!isUuid(recordingId) || !isUuid(summaryId)) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    const { rows } = await db.query<SummaryRow>(
      `SELECT s.id, s.recording_id, s.model_key, s.content, s.status, s.error, s.created_at
         FROM recording_summaries s
         JOIN recordings r ON r.id = s.recording_id
        WHERE s.id = $1 AND s.recording_id = $2 AND r.user_id = $3`,
      [summaryId, recordingId, userIdOf(res)],
    );
    if (!rows[0]) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json(toSummaryDto(rows[0]));
  });

  return router;
}
