import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, Loader2, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { exportSummaryXlsx, modelLabelOf } from '../lib/exportSummary';
import { errorText } from '../lib/format';
import {
  ErrorNotice,
  PageHeader,
  Spinner,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../components/ui';
import { useAsync, useToast } from '../state/AppState';
import type { RecordingSummaryEntry } from '../types';

function StatusBadge({ status }: { status: RecordingSummaryEntry['status'] }) {
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
        <Loader2 className="h-3 w-3 animate-spin" /> Đang tóm tắt
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
        Lỗi
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
      Xong
    </span>
  );
}

function SummaryView({
  entry,
  recordingTitle,
  modelLabel,
}: {
  entry: RecordingSummaryEntry;
  recordingTitle: string;
  modelLabel: string;
}) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const content = entry.content;

  async function doExport() {
    setExporting(true);
    try {
      const message = await exportSummaryXlsx(recordingTitle, modelLabel, entry);
      toast.success(message);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setExporting(false);
    }
  }

  if (entry.status === 'processing') {
    return <Spinner label="Đang tạo bản tóm tắt..." />;
  }
  if (entry.status === 'failed' || !content) {
    return <ErrorNotice message={entry.error ?? 'Không tạo được bản tóm tắt.'} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{content.tieuDe}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {modelLabel} · {new Date(entry.createdAt).toLocaleString('vi-VN')}
          </p>
        </div>
        <button onClick={() => void doExport()} disabled={exporting} className={secondaryButtonClass}>
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}{' '}
          Xuất Excel
        </button>
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Tóm tắt</h3>
        <p className="whitespace-pre-wrap text-sm text-slate-700">{content.tomTat}</p>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Các ý chính</h3>
        {content.cacYChinh.length === 0 ? (
          <p className="text-sm text-slate-400">Không đề cập.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {content.cacYChinh.map((item, i) => (
              <li key={i}>
                {item.y}
                {item.moc && <span className="ml-2 text-xs text-slate-400">[{item.moc}]</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Quyết định</h3>
        {content.quyetDinh.length === 0 ? (
          <p className="text-sm text-slate-400">Không đề cập.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {content.quyetDinh.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Việc cần làm</h3>
        {content.viecCanLam.length === 0 ? (
          <p className="text-sm text-slate-400">Không đề cập.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2">Việc</th>
                  <th className="px-3 py-2">Người phụ trách</th>
                  <th className="px-3 py-2">Hạn</th>
                  <th className="px-3 py-2">Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {content.viecCanLam.map((task, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="px-3 py-2">{task.viec}</td>
                    <td className="px-3 py-2 text-slate-500">{task.nguoiPhuTrach ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-500">{task.han ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-500">{task.ghiChu ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Vấn đề còn mở</h3>
        {content.vanDeConMo.length === 0 ? (
          <p className="text-sm text-slate-400">Không đề cập.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {content.vanDeConMo.map((v, i) => (
              <li key={i}>{v}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function SummaryPage({ id, onBack }: { id: string; onBack: () => void }) {
  const toast = useToast();
  const recording = useAsync(() => api.recordings.get(id), [id]);
  const models = useAsync(() => api.summaries.listModels(), []);
  const summaries = useAsync(() => api.summaries.list(id), [id]);
  const [modelKey, setModelKey] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (models.data && models.data.length > 0 && !modelKey) setModelKey(models.data[0]!.modelKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models.data]);

  useEffect(() => {
    if (summaries.data && summaries.data.length > 0 && !activeId) {
      setActiveId(summaries.data[0]!.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaries.data]);

  // Poll while the active summary (or any summary in the list) is still processing —
  // same spirit as RecordingDetailPage's transcription-progress poll.
  useEffect(() => {
    const anyProcessing = summaries.data?.some((s) => s.status === 'processing');
    if (!anyProcessing) return;
    pollTimer.current = setInterval(() => summaries.reload(), 2500);
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaries.data]);

  async function createSummary() {
    if (!modelKey) return;
    setCreating(true);
    try {
      const entry = await api.summaries.create(id, modelKey);
      setActiveId(entry.id);
      summaries.reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setCreating(false);
    }
  }

  if (recording.loading || models.loading || summaries.loading) {
    return (
      <div className="flex-1">
        <Spinner />
      </div>
    );
  }
  if (recording.error || !recording.data) {
    return (
      <div className="flex-1 p-4 sm:p-8">
        <ErrorNotice message={recording.error ?? 'Không tìm thấy bản ghi.'} />
      </div>
    );
  }

  const active = summaries.data?.find((s) => s.id === activeId) ?? null;

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-8">
      <button
        onClick={onBack}
        className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {recording.data.title}
      </button>
      <PageHeader title="Tóm tắt nội dung cuộc họp" subtitle={recording.data.title} />

      {models.error && <ErrorNotice message={models.error} />}
      {!models.error && (
        <div className="mb-6 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Model AI</span>
            <select
              value={modelKey}
              onChange={(e) => setModelKey(e.target.value)}
              className={inputClass}
            >
              {models.data?.map((m) => (
                <option key={m.modelKey} value={m.modelKey}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={() => void createSummary()}
            disabled={creating || !modelKey}
            className={primaryButtonClass}
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{' '}
            Tóm tắt
          </button>
        </div>
      )}

      {summaries.error && <ErrorNotice message={summaries.error} />}

      {summaries.data && summaries.data.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {summaries.data.map((s) => (
            <button
              key={s.id}
              onClick={() => setActiveId(s.id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${
                s.id === activeId
                  ? 'border-indigo-400 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {modelLabelOf(models.data ?? [], s.modelKey)} <StatusBadge status={s.status} />
            </button>
          ))}
        </div>
      )}

      {active ? (
        <SummaryView
          entry={active}
          recordingTitle={recording.data.title}
          modelLabel={modelLabelOf(models.data ?? [], active.modelKey)}
        />
      ) : (
        !summaries.data?.length && (
          <p className="text-sm text-slate-400">
            Chưa có bản tóm tắt nào. Chọn model và bấm "Tóm tắt" để bắt đầu.
          </p>
        )
      )}
    </div>
  );
}
