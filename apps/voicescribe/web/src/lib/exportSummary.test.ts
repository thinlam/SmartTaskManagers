import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildSummaryWorkbook, modelLabelOf } from './exportSummary';
import type { RecordingSummaryEntry } from '../types';

const entry: RecordingSummaryEntry = {
  id: 's1',
  recordingId: 'r1',
  modelKey: 'gemma-3-12b-it',
  status: 'done',
  error: null,
  createdAt: '2026-12-13T10:00:00.000Z',
  content: {
    tieuDe: 'Họp kế hoạch quý 4',
    tomTat: 'Nhóm thống nhất ưu tiên tính năng A.',
    cacYChinh: [{ y: 'Ưu tiên tính năng A', moc: '1:23' }],
    quyetDinh: ['Làm tính năng A trước'],
    viecCanLam: [{ viec: 'Viết spec', nguoiPhuTrach: 'Lâm', han: '2026-12-20' }],
    vanDeConMo: ['Chưa rõ ngân sách'],
  },
};

describe('buildSummaryWorkbook', () => {
  it('produces a workbook with the 3 required sheets, and the data survives a reopen', async () => {
    const workbook = await buildSummaryWorkbook('Cuộc họp mẫu', 'Gemma 3 12B', entry);
    const buffer = await workbook.xlsx.writeBuffer();

    const reopened = new ExcelJS.Workbook();
    await reopened.xlsx.load(buffer as unknown as Buffer);

    expect(reopened.worksheets.map((s) => s.name)).toEqual([
      'Tổng quan',
      'Nội dung chính',
      'Quyết định & việc cần làm',
    ]);

    const overview = reopened.getWorksheet('Tổng quan')!;
    expect(overview.getRow(2).getCell(1).value).toBe('Tiêu đề');
    expect(overview.getRow(2).getCell(2).value).toBe('Họp kế hoạch quý 4');
    expect(overview.getRow(1).getCell(1).font?.bold).toBe(true);

    const mainPoints = reopened.getWorksheet('Nội dung chính')!;
    expect(mainPoints.getRow(2).getCell(1).value).toBe('Ưu tiên tính năng A');
    expect(mainPoints.getRow(2).getCell(2).value).toBe('1:23');

    const decisions = reopened.getWorksheet('Quyết định & việc cần làm')!;
    expect(decisions.getRow(2).getCell(1).value).toBe('Làm tính năng A trước');
    expect(decisions.getRow(2).getCell(2).value).toBe('Viết spec');
    expect(decisions.getRow(2).getCell(3).value).toBe('Lâm');
  });

  it('throws when the summary has no content yet', async () => {
    await expect(
      buildSummaryWorkbook('x', 'y', { ...entry, content: null, status: 'processing' }),
    ).rejects.toThrow();
  });
});

describe('modelLabelOf', () => {
  it('resolves a known modelKey to its label, falling back to the key itself', () => {
    const models = [{ modelKey: 'gemma-3-12b-it', label: 'Gemma 3 12B' }];
    expect(modelLabelOf(models, 'gemma-3-12b-it')).toBe('Gemma 3 12B');
    expect(modelLabelOf(models, 'unknown')).toBe('unknown');
  });
});
