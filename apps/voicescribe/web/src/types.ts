export interface LabeledSegment {
  text: string;
  start: number;
  end: number;
  speaker: string;
  /** Ordered ids into Recording.words — see that field's comment. Absent = old/approximate data, use start/end as-is. */
  wordIds?: string[];
}

/** A soft-deleted segment sitting in the recording's trash — see Recording.trash. */
export interface TrashedSegment {
  id: string;
  segment: LabeledSegment;
  deletedAt: string;
}

/** One word with its own timestamp (seconds) — see Recording.words. */
export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  createdAt: string;
}

export interface AppConfig {
  signupCodeRequired: boolean;
  diarizationEnabled: boolean;
  maxUploadMb: number;
}

export interface Folder {
  id: string;
  name: string;
  createdAt: string;
  recordingCount: number;
}

export type RecordingStatus = 'processing' | 'done' | 'failed';
export type DenoiseLevel = 'off' | 'light' | 'medium' | 'strong';

export interface RecordingSummary {
  id: string;
  title: string;
  fileName: string;
  folderId: string | null;
  folderName: string | null;
  durationSec: number;
  speakerCount: number;
  preview: string;
  status: RecordingStatus;
  progressDone: number;
  progressTotal: number;
  error: string | null;
  createdAt: string;
}

export interface RecordingNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface Recording {
  id: string;
  folderId: string | null;
  folderName: string | null;
  title: string;
  fileName: string;
  durationSec: number;
  text: string;
  segments: LabeledSegment[];
  /** Recording-level word list that segments' `wordIds` reference. */
  words: Word[];
  speakerNames: Record<string, string>;
  /** Persisted list of speaker keys for this recording, independent of which segments are currently assigned to whom — never re-derived from `segments`. */
  speakerRoster: string[];
  /** Soft-deleted segments — restorable until permanently deleted from the trash panel. */
  trash: TrashedSegment[];
  notes: RecordingNote[];
  processingTimeMs: number;
  diarizationError: string | null;
  /** Whether the original audio was kept on the server for in-app playback (older recordings may not have it). */
  hasAudio: boolean;
  /** Whether a denoised copy exists (denoiseLevel was not "off" and filtering succeeded). */
  hasFilteredAudio: boolean;
  denoiseLevel: DenoiseLevel;
  status: RecordingStatus;
  progressDone: number;
  progressTotal: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RecordingStats {
  count: number;
  totalDurationSec: number;
}

export interface SummaryModelOption {
  modelKey: string;
  label: string;
}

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

export interface RecordingSummaryEntry {
  id: string;
  recordingId: string;
  modelKey: string;
  content: SummaryContent | null;
  status: RecordingStatus;
  error: string | null;
  createdAt: string;
}

export type Route =
  | { page: 'new' }
  | { page: 'library'; folderId?: string }
  | { page: 'detail'; id: string }
  | { page: 'summary'; id: string }
  | { page: 'folders' }
  | { page: 'settings' };

export type PageName = Route['page'];
