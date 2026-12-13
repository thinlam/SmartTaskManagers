import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import { api, audioUrl } from '../lib/api';
import type { LabeledSegment } from '../types';
import {
  countWords,
  errorText,
  formatDateTime,
  formatDuration,
  progressPercent,
} from '../lib/format';
import {
  exportDocx,
  exportSrt,
  exportTxt,
  SaveCancelled,
  toPlainText,
  type ExportDoc,
  type ViewMode,
} from '../lib/export';
import {
  assignBlockSpeaker,
  buildBlocks,
  clock,
  deleteBlock,
  displayName,
  findSpeakerByName,
  mergeSpeakers,
  nextSpeakerKey,
  omitKey,
  paragraphOf,
  speakerOrderOf,
  validateSpeakerName,
  type Block,
} from '../lib/transcript';
import { PLAYBACK_RATES, useAudioPlayer } from '../lib/audioPlayer';
import { playbackRanges } from '../lib/words';
import { restoreTrashItem, toTrashItem } from '../lib/trash';
import { TrashPanel } from '../components/TrashPanel';
import {
  ParagraphTranscript,
  SpeakerTranscript,
  colorOf,
  type SegmentsChange,
} from '../components/TranscriptView';
import {
  Card,
  ConfirmDialog,
  dangerButtonClass,
  ErrorNotice,
  ProgressBar,
  Spinner,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../components/ui';
import { useAsync, useToast } from '../state/AppState';

const MODE_KEY = 'voicescribe.viewMode';

function loadMode(): ViewMode | null {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    return stored === 'paragraph' || stored === 'speakers' ? stored : null;
  } catch {
    return null;
  }
}

function baseNameOf(title: string): string {
  return title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'ban-ghi';
}

function ModeSwitch({ mode, onChange }: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  const options: { value: ViewMode; label: string }[] = [
    { value: 'paragraph', label: 'Đoạn văn' },
    { value: 'speakers', label: 'Phân người nói' },
  ];
  return (
    <div
      role="tablist"
      aria-label="Chế độ hiển thị"
      className="inline-flex rounded-xl bg-slate-100 p-1"
    >
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={mode === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
            mode === o.value
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ExportMenu({ doc }: { doc: ExportDoc }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const items = [
    {
      label: 'Word (.docx)',
      hint: 'Văn bản định dạng sẵn',
      Icon: FileText,
      run: () => exportDocx(doc),
    },
    { label: 'Văn bản (.txt)', hint: 'Văn bản thuần', Icon: FileText, run: () => exportTxt(doc) },
    {
      label: 'Phụ đề (.srt)',
      hint: 'Có mốc thời gian',
      Icon: Subtitles,
      run: () => exportSrt(doc),
    },
  ];

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className={primaryButtonClass}
        aria-expanded={open}
      >
        <Download className="h-3.5 w-3.5" /> Xuất file <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-20 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          {items.map(({ label, hint, Icon, run }) => (
            <button
              key={label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                run()
                  .then((message) => toast.success(message))
                  .catch((err: unknown) => {
                    if (err instanceof SaveCancelled) return;
                    toast.error(`Không lưu được file: ${errorText(err)}`);
                  });
              }}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-slate-50"
            >
              <Icon className="h-4 w-4 text-slate-400" />
              <span>
                <span className="block text-sm font-medium text-slate-800">{label}</span>
                <span className="block text-xs text-slate-400">{hint}</span>
              </span>
            </button>
          ))}
          <p className="mt-1 border-t border-slate-100 px-3 pb-1 pt-2 text-xs text-slate-400">
            Nội dung xuất theo chế độ đang xem:{' '}
            <strong className="font-medium text-slate-500">
              {doc.mode === 'paragraph' ? 'Đoạn văn' : 'Phân người nói'}
            </strong>
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Playback bar for the whole recording — play/pause, scrub, speed, ±5s. Lives
 * above the transcript; per-block "nghe đoạn này" buttons (TranscriptView)
 * drive the same underlying <audio> via the `player` passed down from the page.
 */
function AudioPlayerBar({
  player,
  loopBlock,
  onToggleLoopBlock,
  hasFilteredAudio,
  playFiltered,
  onTogglePlayFiltered,
}: {
  player: ReturnType<typeof useAudioPlayer>;
  loopBlock: boolean;
  onToggleLoopBlock: () => void;
  hasFilteredAudio: boolean;
  playFiltered: boolean;
  onTogglePlayFiltered: (filtered: boolean) => void;
}) {
  const {
    isPlaying,
    currentTime,
    duration,
    rate,
    error,
    activeRange,
    toggle,
    seekBy,
    seekTo,
    setRate,
  } = player;

  return (
    <div
      data-tour="audio-player"
      className="flex flex-col gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={toggle}
          aria-label={isPlaying ? 'Dừng' : 'Phát'}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white hover:bg-indigo-500"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          onClick={() => seekBy(-5)}
          aria-label="Lùi 5 giây"
          title="Lùi 5 giây"
          className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <button
          onClick={() => seekBy(5)}
          aria-label="Tiến 5 giây"
          title="Tiến 5 giây"
          className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <RotateCw className="h-4 w-4" />
        </button>

        <span className="w-[72px] shrink-0 text-right font-mono text-xs text-slate-500">
          {clock(currentTime)} / {clock(duration)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(currentTime, duration)}
          onChange={(e) => seekTo(Number(e.target.value))}
          aria-label="Tua"
          className="min-w-[120px] flex-1 accent-indigo-600"
        />

        {activeRange && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700">
            <Repeat className="h-3 w-3" /> Đang nghe đoạn
          </span>
        )}

        <button
          onClick={onToggleLoopBlock}
          aria-pressed={loopBlock}
          title="Lặp lại đoạn đang nghe"
          className={`flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium ${
            loopBlock ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" /> Lặp đoạn
        </button>

        <select
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          aria-label="Tốc độ phát"
          className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600"
        >
          {PLAYBACK_RATES.map((r) => (
            <option key={r} value={r}>
              {r}x
            </option>
          ))}
        </select>
      </div>
      {hasFilteredAudio && (
        <div
          role="tablist"
          aria-label="Nghe bản gốc hay bản đã lọc tạp âm"
          className="inline-flex w-fit rounded-lg bg-slate-100 p-0.5 text-xs"
        >
          {(
            [
              [false, 'Bản gốc'],
              [true, 'Đã lọc tạp âm'],
            ] as const
          ).map(([filtered, label]) => (
            <button
              key={label}
              role="tab"
              aria-selected={playFiltered === filtered}
              onClick={() => onTogglePlayFiltered(filtered)}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                playFiltered === filtered
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-rose-500">{error}</p>}
    </div>
  );
}

export function RecordingDetailPage({
  id,
  onBack,
  onChanged,
  onOpenSummary,
}: {
  id: string;
  onBack: () => void;
  onChanged: () => void;
  onOpenSummary: (id: string) => void;
}) {
  const toast = useToast();
  const recording = useAsync(() => api.recordings.get(id), [id]);
  const folders = useAsync(() => api.folders.list(), []);
  const [search, setSearch] = useState('');
  const [chosenMode, setChosenMode] = useState<ViewMode | null>(loadMode);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loopBlock, setLoopBlock] = useState(false);
  const [newSpeakerDraft, setNewSpeakerDraft] = useState('');
  const [newSpeakerError, setNewSpeakerError] = useState<string | null>(null);
  const [mergeConfirm, setMergeConfirm] = useState<{
    fromRaw: string;
    toRaw: string;
    name: string;
  } | null>(null);
  const [deleteSpeaker, setDeleteSpeaker] = useState<{ raw: string; name: string } | null>(null);
  const [reassignTo, setReassignTo] = useState('');
  const [lastDeleted, setLastDeleted] = useState<{
    segments: LabeledSegment[];
    trashId: string;
  } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);

  const rec = recording.data;
  // Fallback for a backend that hasn't been deployed/migrated yet (no `words` column/field
  // returned at all) — without this, every word-level helper below crashes on `.map()` of
  // undefined the moment a recording loads, which is exactly what blanked the screen.
  const recWords = rec?.words ?? [];
  const processing = rec?.status === 'processing';
  const [playFiltered, setPlayFiltered] = useState(false);
  const src = rec ? audioUrl(rec.id, rec.hasAudio, playFiltered ? 'filtered' : undefined) : null;
  const player = useAudioPlayer(src);

  /** Playback ranges covering a block's actual words right now — not its old start/end —
   * so a block always plays exactly the text currently in it (see Việc B in the plan). Pads
   * only the very first start and very last end; internal gaps (if any) stay real gaps,
   * played across by playSequence below. */
  const rangesForBlock = useCallback(
    (block: Block) => {
      if (!rec) return [{ start: block.start, end: block.end }];
      const raw: { start: number; end: number }[] = [];
      for (let i = block.from; i <= block.to; i++) {
        const seg = rec.segments[i];
        if (seg) raw.push(...playbackRanges(recWords, seg, 0));
      }
      const merged: { start: number; end: number }[] = [];
      for (const r of raw) {
        const last = merged[merged.length - 1];
        if (last && r.start - last.end <= 2) {
          last.end = r.end;
        } else {
          merged.push({ ...r });
        }
      }
      if (merged.length === 0) return [{ start: block.start, end: block.end }];
      merged[0]!.start = Math.max(0, merged[0]!.start - 0.1);
      merged[merged.length - 1]!.end += 0.1;
      return merged;
    },
    [rec],
  );

  // The "nghe đoạn này" button toggles: clicking the block already playing stops it.
  // Which block is "playing" is derived from currentTime in SpeakerTranscript
  // (via its own `blocks`), not tracked here — that way it stays correct
  // whichever way playback started (this button, or the main play bar).
  const playBlock = useCallback(
    (block: Block) => {
      const range = player.activeRange;
      if (range && range.start === block.start && range.end === block.end) {
        player.stopRange();
        return;
      }
      const ranges = rangesForBlock(block);
      if (ranges.length > 1) {
        toast.info('Đoạn có phần âm thanh không liên tục.');
      }
      player.playSequence(ranges, loopBlock);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [player.activeRange, loopBlock, rangesForBlock],
  );

  // Space play/pause, ←/→ seek 5s — only when not typing in a field (editing a
  // segment, the title, a note, or the search box all use real inputs/textareas).
  useEffect(() => {
    if (!src) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea)$/i.test(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        player.seekBy(-5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        player.seekBy(5);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  // While the server transcribes in the background, poll for progress until it settles.
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      api.recordings
        .get(id)
        .then((fresh) => {
          recording.setData(fresh);
          if (fresh.status !== 'processing') onChanged();
        })
        .catch(() => undefined); // transient network errors: keep polling
    }, 2500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processing, id]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && lastDeleted) {
        e.preventDefault();
        undoDelete();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastDeleted]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  // `speakerRoster` is the source of truth (persisted, independent of segments — see
  // migration 005). The fallback only matters for a recording that somehow has an
  // empty roster (shouldn't happen post-migration, but segments are the last resort
  // rather than showing nothing).
  const speakerOrder = useMemo(
    () => (rec?.speakerRoster.length ? rec.speakerRoster : speakerOrderOf(rec?.segments ?? [])),
    [rec?.speakerRoster, rec?.segments],
  );
  const multiSpeaker = speakerOrder.length > 1;
  const mode: ViewMode = chosenMode ?? (multiSpeaker ? 'speakers' : 'paragraph');

  const speakerStats = useMemo(() => {
    if (!rec) return [];
    const totals = new Map<string, number>();
    for (const seg of rec.segments) {
      totals.set(seg.speaker, (totals.get(seg.speaker) ?? 0) + Math.max(0, seg.end - seg.start));
    }
    const sum = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
    return speakerOrder.map((raw, i) => ({
      raw,
      name: displayName(rec.speakerNames, raw),
      seconds: totals.get(raw) ?? 0,
      percent: Math.round(((totals.get(raw) ?? 0) / sum) * 100),
      inUse: rec.segments.some((seg) => seg.speaker === raw),
      color: colorOf(i).dot,
    }));
  }, [rec, speakerOrder]);

  /** Adds a brand-new speaker to the roster, not tied to any block. Rejects an invalid/duplicate name inline, not a toast. */
  function addSpeakerToRoster(name: string) {
    const error = validateSpeakerName(name, speakerOrder, rec!.speakerNames);
    if (error) {
      setNewSpeakerError(error);
      return;
    }
    const raw = nextSpeakerKey(speakerOrder);
    void save({
      speakerRoster: [...speakerOrder, raw],
      speakerNames: { ...rec!.speakerNames, [raw]: name.trim() },
    });
    setNewSpeakerDraft('');
    setNewSpeakerError(null);
  }

  /** Adds a brand-new speaker AND assigns this block to it, in one save. Rejects a duplicate name. */
  function createSpeakerForBlock(name: string, block: Block) {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (findSpeakerByName(speakerOrder, rec!.speakerNames, trimmed)) {
      toast.error('Tên người nói đã tồn tại.');
      return;
    }
    const raw = nextSpeakerKey(speakerOrder);
    void save({
      segments: assignBlockSpeaker(rec!.segments, block, raw),
      speakerRoster: [...speakerOrder, raw],
      speakerNames: { ...rec!.speakerNames, [raw]: trimmed },
    });
  }

  /** Renames a speaker everywhere (just the one Speaker entry — all its segments follow via speakerNames/raw key). */
  function renameSpeakerEverywhere(raw: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed === displayName(rec!.speakerNames, raw)) return;
    const collision = findSpeakerByName(speakerOrder, rec!.speakerNames, trimmed, raw);
    if (collision) {
      setMergeConfirm({ fromRaw: raw, toRaw: collision, name: trimmed });
      return;
    }
    void save({ speakerNames: { ...rec!.speakerNames, [raw]: trimmed } });
  }

  function confirmMerge() {
    if (!mergeConfirm || !rec) return;
    const { fromRaw, toRaw } = mergeConfirm;
    void save(
      {
        segments: mergeSpeakers(rec.segments, fromRaw, toRaw),
        speakerRoster: speakerOrder.filter((raw) => raw !== fromRaw),
        speakerNames: omitKey(rec.speakerNames, fromRaw),
      },
      'Đã gộp người nói.',
    );
    setMergeConfirm(null);
  }

  function askDeleteSpeaker(raw: string) {
    if (speakerOrder.length <= 1) {
      toast.error('Phải còn ít nhất một người nói.');
      return;
    }
    setReassignTo(speakerOrder.find((r) => r !== raw) ?? '');
    setDeleteSpeaker({ raw, name: displayName(rec!.speakerNames, raw) });
  }

  function confirmDeleteSpeaker() {
    if (!deleteSpeaker || !rec) return;
    const { raw } = deleteSpeaker;
    const inUse = rec.segments.some((seg) => seg.speaker === raw);
    void save(
      {
        segments: inUse ? mergeSpeakers(rec.segments, raw, reassignTo) : rec.segments,
        speakerRoster: speakerOrder.filter((r) => r !== raw),
        speakerNames: omitKey(rec.speakerNames, raw),
      },
      'Đã xóa người nói.',
    );
    setDeleteSpeaker(null);
  }

  if (recording.loading && !rec)
    return (
      <div className="flex-1">
        <Spinner />
      </div>
    );
  if (!rec) {
    return (
      <div className="flex-1 p-4 sm:p-8">
        <button
          onClick={onBack}
          className="mb-4 text-sm font-medium text-indigo-600 hover:underline"
        >
          ← Thư viện
        </button>
        <ErrorNotice
          message={recording.error ?? 'Không tìm thấy bản ghi.'}
          onRetry={recording.reload}
        />
      </div>
    );
  }

  async function save(patch: Parameters<typeof api.recordings.update>[1], success?: string) {
    setSaving(true);
    try {
      const updated = await api.recordings.update(id, patch);
      recording.setData(updated);
      onChanged();
      if (success) toast.success(success);
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function chooseMode(next: ViewMode) {
    setChosenMode(next);
    setEditing(false);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* preference just won't persist */
    }
  }

  function exportDoc(r: NonNullable<typeof rec>): ExportDoc {
    const named = (raw: string) => displayName(r.speakerNames, raw);
    const segments = r.segments.map((s) => ({ ...s, speaker: named(s.speaker) }));
    return {
      mode,
      title: r.title,
      fileBase: baseNameOf(r.title),
      paragraph: paragraphOf(r),
      blocks: buildBlocks(segments, speakerOrder.length > 1),
      segments,
    };
  }

  async function copyText(r: NonNullable<typeof rec>) {
    try {
      await navigator.clipboard.writeText(toPlainText(exportDoc(r)));
      toast.success('Đã sao chép.');
    } catch {
      toast.error('Không sao chép được. Hãy thử xuất file.');
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await api.recordings.remove(id);
      toast.success('Đã xóa bản ghi.');
      onChanged();
      onBack();
    } catch (err) {
      toast.error(errorText(err));
      setDeleting(false);
    }
  }

  function commitTitle() {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (next && next !== rec!.title) void save({ title: next });
  }

  function addNote() {
    const text = noteDraft.trim();
    if (!text) return;
    setNoteDraft('');
    void save({
      notes: [
        ...rec!.notes,
        { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() },
      ],
    });
  }

  function changeSegments(change: SegmentsChange) {
    void save({
      segments: change.segments,
      ...(change.speakerNames ? { speakerNames: change.speakerNames } : {}),
      ...(change.words ? { words: change.words } : {}),
    });
  }

  /** Deletes a block without asking first — keeps the prior segments 8s so the user can undo (toast or Ctrl+Z). */
  /** Deletes a block — soft delete (see plan's Việc 2): it lands in the trash panel
   * (restorable any time), while this 8s toast/Ctrl+Z still offers the instant undo
   * people expect from a delete action. Audio is never touched either way. */
  function deleteBlockWithUndo(block: Block) {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const segment = rec!.segments[block.from];
    if (!segment) return;
    const trashItem = toTrashItem(segment);
    setLastDeleted({ segments: rec!.segments, trashId: trashItem.id });
    undoTimerRef.current = setTimeout(() => setLastDeleted(null), 8000);
    void save({ segments: deleteBlock(rec!.segments, block), trash: [...rec!.trash, trashItem] });
  }

  function undoDelete() {
    if (!lastDeleted) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    void save({
      segments: lastDeleted.segments,
      trash: rec!.trash.filter((t) => t.id !== lastDeleted.trashId),
    });
    setLastDeleted(null);
  }

  function restoreFromTrash(ids: string[]) {
    if (!rec || ids.length === 0) return;
    let segments = rec.segments;
    let speakerRoster = rec.speakerRoster;
    let speakerNames = rec.speakerNames;
    for (const id of ids) {
      const item = rec.trash.find((t) => t.id === id);
      if (!item) continue;
      const result = restoreTrashItem(segments, speakerRoster, speakerNames, item);
      segments = result.segments;
      speakerRoster = result.speakerRoster;
      speakerNames = result.speakerNames;
    }
    void save(
      {
        segments,
        speakerRoster,
        speakerNames,
        trash: rec.trash.filter((t) => !ids.includes(t.id)),
      },
      ids.length > 1 ? `Đã khôi phục ${ids.length} đoạn.` : 'Đã khôi phục đoạn.',
    );
  }

  function permanentlyDeleteFromTrash(ids: string[]) {
    if (!rec || ids.length === 0) return;
    void save(
      { trash: rec.trash.filter((t) => !ids.includes(t.id)) },
      ids.length > 1 ? `Đã xóa vĩnh viễn ${ids.length} đoạn.` : 'Đã xóa vĩnh viễn đoạn.',
    );
  }

  const paragraph = paragraphOf(rec);
  const done = rec.status === 'done';

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-8">
      <button
        onClick={onBack}
        className="mb-3 flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Thư viện
      </button>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <div className="flex max-w-2xl items-center gap-2">
              <input
                autoFocus
                className={`${inputClass} text-xl font-bold`}
                value={titleDraft}
                maxLength={200}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
              />
              <button
                onClick={commitTitle}
                aria-label="Lưu tiêu đề"
                className="flex min-h-11 min-w-11 items-center justify-center rounded text-emerald-600 hover:bg-emerald-50"
              >
                <Check className="h-5 w-5" />
              </button>
              <button
                onClick={() => setEditingTitle(false)}
                aria-label="Hủy"
                className="flex min-h-11 min-w-11 items-center justify-center rounded text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <h1 className="truncate text-2xl font-bold text-slate-900">{rec.title}</h1>
              <button
                onClick={() => {
                  setTitleDraft(rec.title);
                  setEditingTitle(true);
                }}
                aria-label="Đổi tiêu đề"
                title="Đổi tiêu đề"
                className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <Pencil className="h-4 w-4" />
              </button>
            </div>
          )}
          <p className="mt-1 text-sm text-slate-400">
            {done
              ? `${formatDateTime(rec.createdAt)} · ${formatDuration(rec.durationSec)} · ${speakerOrder.length || 1} người nói · ${countWords(paragraph)} từ`
              : `${formatDateTime(rec.createdAt)} · ${rec.fileName}`}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {done && (
            <>
              <button onClick={() => void copyText(rec)} className={secondaryButtonClass}>
                <Copy className="h-3.5 w-3.5" /> Sao chép
              </button>
              <span data-tour="export-menu">
                <ExportMenu doc={exportDoc(rec)} />
              </span>
              <button onClick={() => onOpenSummary(id)} className={secondaryButtonClass}>
                <Sparkles className="h-3.5 w-3.5" /> Tóm tắt cuộc họp
              </button>
            </>
          )}
          {done && (
            <button
              data-tour="trash-button"
              onClick={() => setTrashOpen(true)}
              className={secondaryButtonClass}
              title="Thùng rác"
            >
              <Trash2 className="h-3.5 w-3.5" /> Thùng rác
              {rec.trash.length > 0 && (
                <span className="ml-0.5 rounded-full bg-slate-200 px-1.5 text-xs font-semibold text-slate-600">
                  {rec.trash.length}
                </span>
              )}
            </button>
          )}
          <button
            onClick={() => setConfirmDelete(true)}
            aria-label="Xóa bản ghi"
            title="Xóa bản ghi"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {rec.status === 'processing' && (
        <Card className="mx-auto max-w-xl py-10 text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-indigo-600" />
          <h2 className="mt-4 text-lg font-semibold text-slate-900">
            Đang chuyển thành văn bản...
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {rec.progressTotal > 0
              ? `Đã xử lý ${rec.progressDone}/${rec.progressTotal} đoạn (${progressPercent(rec.progressDone, rec.progressTotal)}%)`
              : 'Đang chuẩn bị file âm thanh...'}
          </p>
          <ProgressBar
            percent={progressPercent(rec.progressDone, rec.progressTotal)}
            className="mx-auto mt-4 max-w-sm"
          />
          <p className="mt-4 text-xs text-slate-400">
            Quá trình chạy nền trên máy chủ. Bạn có thể rời trang này, bản ghi sẽ hiện trong Thư
            viện khi xong.
          </p>
        </Card>
      )}

      {rec.status === 'failed' && (
        <Card className="mx-auto max-w-xl py-10 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-rose-500" />
          <h2 className="mt-4 text-lg font-semibold text-slate-900">Không xử lý được file này</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            {rec.error ?? 'Đã xảy ra lỗi không xác định.'}
          </p>
          <p className="mt-4 text-xs text-slate-400">Hãy xóa bản ghi này và tải file lên lại.</p>
        </Card>
      )}

      {done && (
        <div className="grid grid-cols-1 gap-6 expanded:grid-cols-[1fr_300px]">
          <Card className="min-w-0 p-0" data-tour="transcript-view">
            {src && (
              <>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption -- this is a voice recording, not a video; no captions track exists. */}
                <audio ref={player.audioRef} src={src} preload="metadata" />
                <AudioPlayerBar
                  player={player}
                  loopBlock={loopBlock}
                  onToggleLoopBlock={() => setLoopBlock((v) => !v)}
                  hasFilteredAudio={rec.hasFilteredAudio}
                  playFiltered={playFiltered}
                  onTogglePlayFiltered={setPlayFiltered}
                />
              </>
            )}
            {rec.status === 'done' && !rec.hasAudio && (
              <p className="border-b border-slate-100 bg-slate-50/60 px-5 py-2 text-xs text-slate-400">
                Không có file âm thanh gốc để nghe lại (bản ghi cũ, hoặc file đã bị mất).
              </p>
            )}
            <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-t-2xl border-b border-slate-100 bg-white/95 px-5 py-3 backdrop-blur">
              <ModeSwitch mode={mode} onChange={chooseMode} />
              <div className="relative ml-auto min-w-[180px] max-w-xs flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm trong bản ghi..."
                  className={`${inputClass} bg-slate-50 py-2 pl-9`}
                />
              </div>
              {(mode === 'speakers' || !editing) && (
                <button
                  data-tour="edit-toggle"
                  onClick={() => setEditing((v) => !v)}
                  className={editing ? primaryButtonClass : secondaryButtonClass}
                >
                  {editing ? (
                    <>
                      <Check className="h-3.5 w-3.5" /> Xong
                    </>
                  ) : (
                    <>
                      <Pencil className="h-3.5 w-3.5" /> Chỉnh sửa
                    </>
                  )}
                </button>
              )}
              {saving && (
                <span className="flex items-center gap-1.5 text-xs text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang lưu...
                </span>
              )}
            </div>

            <div className="p-5">
              {rec.diarizationError && mode === 'speakers' && (
                <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  Không nhận dạng được người nói ({rec.diarizationError}). Toàn bộ nội dung được gán
                  cho một người nói; bạn có thể tự gán lại ở chế độ Chỉnh sửa.
                </div>
              )}

              {rec.segments.length === 0 && !paragraph ? (
                <p className="py-10 text-center text-sm text-slate-400">
                  Bản ghi không có nội dung nhận dạng được.
                </p>
              ) : mode === 'paragraph' ? (
                <ParagraphTranscript
                  text={paragraph}
                  editing={editing}
                  query={search}
                  onCancel={() => setEditing(false)}
                  onSave={async (text) => {
                    if (await save({ text }, 'Đã lưu văn bản.')) setEditing(false);
                  }}
                />
              ) : (
                <SpeakerTranscript
                  segments={rec.segments}
                  words={recWords}
                  speakerOrder={speakerOrder}
                  speakerNames={rec.speakerNames}
                  editing={editing}
                  query={search}
                  onChange={changeSegments}
                  onCreateSpeaker={createSpeakerForBlock}
                  onRenameSpeaker={renameSpeakerEverywhere}
                  onDeleteBlock={deleteBlockWithUndo}
                  canPlayAudio={Boolean(src)}
                  currentTime={player.currentTime}
                  isPlayingAudio={player.isPlaying}
                  onPlayBlock={playBlock}
                  autoScroll
                />
              )}
            </div>
          </Card>

          <div className="flex flex-col gap-5">
            <Card className="p-5">
              <h3 className="mb-3 font-semibold text-slate-900">Thông tin</h3>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">File gốc</dt>
                  <dd className="truncate text-right text-slate-800" title={rec.fileName}>
                    {rec.fileName}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">Xử lý trong</dt>
                  <dd className="text-slate-800">{(rec.processingTimeMs / 1000).toFixed(1)}s</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-slate-500">Thư mục</dt>
                  <dd>
                    <select
                      className="max-w-[160px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
                      value={rec.folderId ?? ''}
                      onChange={(e) =>
                        void save({ folderId: e.target.value || null }, 'Đã chuyển thư mục.')
                      }
                      aria-label="Thư mục"
                    >
                      <option value="">Chưa phân loại</option>
                      {folders.data?.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>
              </dl>
            </Card>

            {done && speakerOrder.length > 0 && (
              <Card className="p-5" data-tour="speaker-card">
                <h3 className="mb-3 font-semibold text-slate-900">Người nói</h3>
                <div className="space-y-3">
                  {speakerStats.map((s) => (
                    <div key={s.raw} className="group">
                      <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                        <input
                          defaultValue={s.name}
                          key={s.name}
                          maxLength={60}
                          onBlur={(e) => renameSpeakerEverywhere(s.raw, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                            if (e.key === 'Escape') {
                              e.currentTarget.value = s.name;
                              e.currentTarget.blur();
                            }
                          }}
                          title="Đổi tên ở mọi đoạn"
                          className="min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 font-medium text-slate-700 outline-none hover:border-slate-200 focus:border-indigo-300 focus:bg-white"
                        />
                        <span className="shrink-0 text-slate-400">
                          {s.inUse ? `${formatDuration(s.seconds)} · ${s.percent}%` : 'Chưa gán'}
                        </span>
                        <button
                          onClick={() => askDeleteSpeaker(s.raw)}
                          aria-label={`Xóa người nói ${s.name}`}
                          title="Xóa người nói"
                          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-slate-300 opacity-0 hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full ${s.color}`} style={{ width: `${s.percent}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-slate-100 pt-3">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newSpeakerDraft}
                      maxLength={60}
                      placeholder="Người nói mới..."
                      onChange={(e) => {
                        setNewSpeakerDraft(e.target.value);
                        setNewSpeakerError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && addSpeakerToRoster(newSpeakerDraft)}
                      aria-invalid={newSpeakerError ? true : undefined}
                      className={`min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-sm outline-none focus:border-indigo-400 ${
                        newSpeakerError ? 'border-rose-400' : 'border-slate-200'
                      }`}
                    />
                    <button
                      onClick={() => addSpeakerToRoster(newSpeakerDraft)}
                      disabled={!newSpeakerDraft.trim()}
                      aria-label="Thêm người nói"
                      className="flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  {newSpeakerError && (
                    <p className="mt-1 text-xs text-rose-600">{newSpeakerError}</p>
                  )}
                </div>
              </Card>
            )}

            <Card className="p-5">
              <h3 className="mb-3 font-semibold text-slate-900">Ghi chú</h3>
              {rec.notes.length === 0 ? (
                <p className="mb-3 text-sm text-slate-400">Chưa có ghi chú.</p>
              ) : (
                <div className="mb-3 flex flex-col gap-2">
                  {rec.notes.map((n) => (
                    <div
                      key={n.id}
                      className="group flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
                    >
                      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {n.text}
                        <span className="mt-0.5 block text-xs text-amber-600">
                          {formatDateTime(n.createdAt)}
                        </span>
                      </p>
                      <button
                        onClick={() => void save({ notes: rec.notes.filter((x) => x.id !== n.id) })}
                        aria-label="Xóa ghi chú"
                        className="flex min-h-11 min-w-11 items-center justify-center rounded text-amber-500 opacity-60 hover:bg-amber-100 hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  value={noteDraft}
                  maxLength={2000}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addNote()}
                  placeholder="Thêm ghi chú..."
                  className={inputClass}
                />
                <button
                  onClick={addNote}
                  disabled={!noteDraft.trim()}
                  className={primaryButtonClass}
                >
                  Thêm
                </button>
              </div>
            </Card>
          </div>
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Xóa bản ghi?"
          message={`"${rec.title}" sẽ bị xóa vĩnh viễn, không thể khôi phục.`}
          confirmLabel="Xóa"
          busy={deleting}
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        />
      )}

      {lastDeleted && (
        <div className="fixed bottom-[calc(var(--sab)+4.5rem)] right-4 z-50 flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 shadow-lg md:bottom-4">
          <Trash2 className="h-4 w-4 shrink-0 text-slate-400" />
          Đã xóa đoạn
          <button
            onClick={undoDelete}
            className="font-semibold text-indigo-600 hover:underline"
          >
            Hoàn tác
          </button>
        </div>
      )}

      {mergeConfirm && (
        <ConfirmDialog
          title="Gộp người nói?"
          message={`Tên "${mergeConfirm.name}" đã dùng cho một người nói khác trong bản ghi này. Gộp hai người nói này lại (mọi đoạn của cả hai sẽ thuộc về một người)?`}
          confirmLabel="Gộp"
          busy={saving}
          onConfirm={confirmMerge}
          onCancel={() => setMergeConfirm(null)}
        />
      )}

      {deleteSpeaker && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xóa người nói"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 px-4 pb-[max(1rem,var(--sab))] pt-[max(1rem,var(--sat))]"
          onClick={() => setDeleteSpeaker(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-slate-900">
              Xóa người nói &ldquo;{deleteSpeaker.name}&rdquo;?
            </h2>
            {speakerStats.find((s) => s.raw === deleteSpeaker.raw)?.inUse ? (
              <>
                <p className="mt-2 text-sm text-slate-600">
                  Người này vẫn còn đoạn được gán. Chuyển các đoạn đó sang người nói nào?
                </p>
                <select
                  value={reassignTo}
                  onChange={(e) => setReassignTo(e.target.value)}
                  className="mt-3 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                >
                  {speakerOrder
                    .filter((raw) => raw !== deleteSpeaker.raw)
                    .map((raw) => (
                      <option key={raw} value={raw}>
                        {displayName(rec.speakerNames, raw)}
                      </option>
                    ))}
                </select>
              </>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                Người này chưa được gán cho đoạn nào, sẽ bị xóa khỏi danh sách.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDeleteSpeaker(null)} className={secondaryButtonClass}>
                Hủy
              </button>
              <button onClick={confirmDeleteSpeaker} className={dangerButtonClass}>
                Xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {trashOpen && (
        <TrashPanel
          trash={rec.trash}
          speakerNames={rec.speakerNames}
          onClose={() => setTrashOpen(false)}
          onRestore={restoreFromTrash}
          onPermanentlyDelete={permanentlyDeleteFromTrash}
        />
      )}
    </div>
  );
}
