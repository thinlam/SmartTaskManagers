import { describe, expect, it } from 'vitest';
import { parseSummaryContent } from './summarize.js';

const validJson = () =>
  JSON.stringify({
    tieuDe: 'Họp kế hoạch quý 4',
    tomTat: 'Nhóm bàn về kế hoạch quý 4. Thống nhất ưu tiên tính năng A trước tính năng B.',
    cacYChinh: [{ y: 'Ưu tiên tính năng A', moc: '1:23' }],
    quyetDinh: ['Làm tính năng A trước'],
    viecCanLam: [{ viec: 'Viết spec tính năng A', nguoiPhuTrach: 'Lâm', han: '2026-12-20' }],
    vanDeConMo: ['Chưa rõ ngân sách'],
  });

describe('parseSummaryContent', () => {
  it('accepts a well-formed JSON response', () => {
    const result = parseSummaryContent(validJson());
    expect(result?.tieuDe).toBe('Họp kế hoạch quý 4');
    expect(result?.cacYChinh).toEqual([{ y: 'Ưu tiên tính năng A', moc: '1:23' }]);
    expect(result?.viecCanLam[0]).toEqual({
      viec: 'Viết spec tính năng A',
      nguoiPhuTrach: 'Lâm',
      han: '2026-12-20',
    });
  });

  it('extracts JSON surrounded by extra prose', () => {
    const result = parseSummaryContent(`Đây là kết quả:\n${validJson()}\nHết.`);
    expect(result?.tieuDe).toBe('Họp kế hoạch quý 4');
  });

  it('strips a <think>...</think> block before parsing', () => {
    const result = parseSummaryContent(`<think>để tôi suy nghĩ...</think>${validJson()}`);
    expect(result?.tieuDe).toBe('Họp kế hoạch quý 4');
  });

  it('rejects malformed JSON', () => {
    expect(parseSummaryContent('không phải JSON gì cả')).toBeNull();
  });

  it('rejects missing required field (tieuDe)', () => {
    const obj = JSON.parse(validJson());
    delete obj.tieuDe;
    expect(parseSummaryContent(JSON.stringify(obj))).toBeNull();
  });

  it('rejects a task with blank "viec"', () => {
    const obj = JSON.parse(validJson());
    obj.viecCanLam = [{ viec: '   ' }];
    expect(parseSummaryContent(JSON.stringify(obj))).toBeNull();
  });

  it('accepts empty arrays (model found nothing for that section)', () => {
    const obj = JSON.parse(validJson());
    obj.cacYChinh = [];
    obj.quyetDinh = [];
    obj.viecCanLam = [];
    obj.vanDeConMo = [];
    expect(parseSummaryContent(JSON.stringify(obj))).not.toBeNull();
  });
});
