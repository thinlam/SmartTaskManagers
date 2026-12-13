import type { RecordingSummaryEntry, SummaryModelOption } from '../types';
import { saveBlob } from './export';

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } } as const;

function styleHeaderRow(row: import('exceljs').Row): void {
  row.font = { bold: true };
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
  });
}

/** Builds the 3-sheet workbook — split out from exportSummaryXlsx so it can be unit-tested without touching the DOM/Tauri/Capacitor via saveBlob. */
export async function buildSummaryWorkbook(
  recordingTitle: string,
  modelLabel: string,
  entry: RecordingSummaryEntry,
): Promise<import('exceljs').Workbook> {
  const content = entry.content;
  if (!content) throw new Error('Bản tóm tắt chưa có nội dung để xuất.');

  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();

  const overview = workbook.addWorksheet('Tổng quan');
  overview.columns = [
    { header: 'Mục', key: 'label', width: 20 },
    { header: 'Nội dung', key: 'value', width: 80 },
  ];
  styleHeaderRow(overview.getRow(1));
  overview.addRows([
    { label: 'Tiêu đề', value: content.tieuDe },
    { label: 'Bản ghi', value: recordingTitle },
    { label: 'Ngày tạo', value: new Date(entry.createdAt).toLocaleString('vi-VN') },
    { label: 'Model dùng', value: modelLabel },
    { label: 'Tóm tắt', value: content.tomTat },
  ]);
  overview.getColumn('value').alignment = { wrapText: true, vertical: 'top' };

  const mainPoints = workbook.addWorksheet('Nội dung chính');
  mainPoints.columns = [
    { header: 'Ý chính', key: 'y', width: 70 },
    { header: 'Mốc thời gian', key: 'moc', width: 16 },
  ];
  styleHeaderRow(mainPoints.getRow(1));
  mainPoints.addRows(content.cacYChinh.map((item) => ({ y: item.y, moc: item.moc ?? '' })));
  mainPoints.getColumn('y').alignment = { wrapText: true, vertical: 'top' };

  const decisions = workbook.addWorksheet('Quyết định & việc cần làm');
  decisions.columns = [
    { header: 'Quyết định', key: 'quyetDinh', width: 50 },
    { header: 'Việc cần làm', key: 'viec', width: 40 },
    { header: 'Người phụ trách', key: 'nguoiPhuTrach', width: 20 },
    { header: 'Hạn', key: 'han', width: 16 },
    { header: 'Ghi chú', key: 'ghiChu', width: 30 },
  ];
  styleHeaderRow(decisions.getRow(1));
  const rowCount = Math.max(content.quyetDinh.length, content.viecCanLam.length, 1);
  for (let i = 0; i < rowCount; i++) {
    const task = content.viecCanLam[i];
    decisions.addRow({
      quyetDinh: content.quyetDinh[i] ?? '',
      viec: task?.viec ?? '',
      nguoiPhuTrach: task?.nguoiPhuTrach ?? '',
      han: task?.han ?? '',
      ghiChu: task?.ghiChu ?? '',
    });
  }
  if (content.vanDeConMo.length) {
    decisions.addRow({});
    decisions.addRow({ quyetDinh: 'Vấn đề còn mở:' }).font = { bold: true };
    for (const issue of content.vanDeConMo) decisions.addRow({ quyetDinh: issue });
  }
  decisions.getColumn('quyetDinh').alignment = { wrapText: true, vertical: 'top' };
  decisions.getColumn('viec').alignment = { wrapText: true, vertical: 'top' };

  return workbook;
}

/**
 * Exports one meeting summary to a 3-sheet .xlsx, client-side — same
 * saveBlob()-based flow as exportDocx/exportTxt/exportSrt in export.ts (Tauri
 * save dialog on desktop, share sheet on Android, plain download in a browser).
 */
export async function exportSummaryXlsx(
  recordingTitle: string,
  modelLabel: string,
  entry: RecordingSummaryEntry,
): Promise<string> {
  const workbook = await buildSummaryWorkbook(recordingTitle, modelLabel, entry);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileBase = recordingTitle.replace(/[\\/:*?"<>|]/g, '_').trim() || 'tom-tat';
  return saveBlob(blob, `${fileBase}-tom-tat.xlsx`);
}

export function modelLabelOf(models: SummaryModelOption[], modelKey: string): string {
  return models.find((m) => m.modelKey === modelKey)?.label ?? modelKey;
}
