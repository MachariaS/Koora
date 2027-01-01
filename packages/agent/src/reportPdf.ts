// The PDF of a prepared report (D4.4), drawn from its frozen figures, so the
// same run always gives the same document. No browser needed: the worker is too
// small to run one.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import type { ReportFigure } from '@koora/analytics';
import { typeLabel } from './reportCommentary';
import type { FrozenReport, ReportRunView } from './reports';

const W = 595.28;
const H = 841.89;
const M = 48;
const INNER = W - M * 2;
const INK = rgb(0.09, 0.09, 0.11);
const MUTED = rgb(0.42, 0.42, 0.46);
const LINE = rgb(0.87, 0.87, 0.89);
const TEAL = rgb(0.05, 0.58, 0.53);
const AMBER = rgb(0.85, 0.47, 0.02);

const number = (n: number) => n.toLocaleString('en-US');
const date = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function show(value: number | null, format: ReportFigure['format']): string {
  if (value === null) return '-';
  return format === 'percent' ? `${number(value)}%` : format === 'days' ? `${number(value)} ${value === 1 ? 'day' : 'days'}` : number(value);
}

/** "monthly-workforce-2026-11.pdf" */
export function reportFileName(run: Pick<ReportRunView, 'reportKey' | 'periodKey'>): string {
  return `${run.reportKey}-${run.periodKey}.pdf`;
}

/** A PDF holds PNG and JPG pictures only. Null for anything else, or a file that is damaged. */
async function embedLogo(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  try {
    return bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

/** `logo` is the picture at the agency's logo address, when the report was prepared by one and it could be read. */
export async function renderReportPdf(organisationName: string, run: ReportRunView, report: FrozenReport, logo?: Uint8Array | null): Promise<Uint8Array> {
  const workforce = report.key === 'weekly-hiring' ? null : report;
  const hiring = report.key === 'weekly-hiring' ? report.hiring : null;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const known = new Set(regular.getCharacterSet());
  // The built-in fonts cover Western European letters; anything else prints as "?".
  const safe = (text: string) =>
    [...text.normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/\u2212/g, '-')].map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const addPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    y = H - M;
  };
  const room = (height: number) => {
    if (y - height < M + 20) addPage();
  };
  const put = (text: string, x: number, at: number, size: number, font: PDFFont = regular, color: RGB = INK) => page.drawText(safe(text), { x, y: at, size, font, color });
  const putRight = (text: string, right: number, at: number, size: number, font: PDFFont = regular, color: RGB = INK) =>
    put(text, right - font.widthOfTextAtSize(safe(text), size), at, size, font, color);
  const fit = (text: string, width: number, size: number, font: PDFFont = regular): string => {
    let out = safe(text);
    if (font.widthOfTextAtSize(out, size) <= width) return out;
    while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > width) out = out.slice(0, -1);
    return `${out.trimEnd()}...`;
  };
  const wrap = (text: string, width: number, size: number, font: PDFFont = regular): string[] => {
    const lines: string[] = [];
    let line = '';
    for (const word of safe(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) lines.push(line);
        line = fit(word, width, size, font);
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  const paragraph = (text: string, size = 10, color = INK) => {
    for (const block of text.split(/\n+/).filter((b) => b.trim())) {
      for (const line of wrap(block, INNER, size)) {
        room(size * 1.45);
        y -= size * 1.45;
        put(line, M, y, size, regular, color);
      }
      y -= 3;
    }
  };
  const heading = (text: string, keep = 60) => {
    room(34 + keep);
    y -= 30;
    put(text, M, y, 12, bold);
    y -= 4;
  };
  /** Draws a table's header, here and on every new page, and returns what adds a row. The `right` columns line up on the right, `spacing` apart. */
  const table = (left: Array<{ name: string; x: number; width: number }>, right: string[], spacing: number) => {
    const edge = (i: number) => M + INNER - (right.length - 1 - i) * spacing;
    const header = () => {
      y -= 18;
      for (const c of left) put(c.name, M + c.x, y, 8, bold, MUTED);
      right.forEach((name, i) => putRight(name, edge(i), y, 8, bold, MUTED));
      y -= 5;
      page.drawLine({ start: { x: M, y }, end: { x: M + INNER, y }, thickness: 0.75, color: LINE });
    };
    header();
    return (cells: string[], font = regular) => {
      if (y - 15 < M + 20) {
        addPage();
        header();
      }
      y -= 14;
      left.forEach((c, i) => put(fit(cells[i]!, c.width, 9, font), M + c.x, y, 9, font));
      cells.slice(left.length).forEach((c, i) => putRight(c, edge(i), y, 9, font));
    };
  };

  // ── First page: who prepared it, title, summary, figures ──
  addPage();
  const { agency } = report;
  if (agency) {
    const image = logo ? await embedLogo(doc, logo) : null;
    const scale = image ? Math.min(1, 160 / image.width, 36 / image.height) : 0;
    const by = `Prepared by ${agency.name}`;
    if (image) {
      y -= image.height * scale;
      page.drawImage(image, { x: M, y, width: image.width * scale, height: image.height * scale });
      putRight(fit(by, INNER - 180, 9), M + INNER, y + (image.height * scale) / 2 - 3, 9, regular, MUTED);
    } else {
      y -= 9;
      put(fit(by, INNER, 9), M, y, 9, regular, MUTED);
    }
    y -= 14;
  }
  y -= 10;
  put(fit(organisationName.toUpperCase(), INNER, 9, bold), M, y, 9, bold, TEAL);
  y -= 26;
  put(report.title, M, y, 21, bold);
  y -= 18;
  put(`${report.period.label}  |  Figures as of ${date(report.builtAt)}`, M, y, 10, regular, MUTED);
  y -= 10;
  if (report.inProgress) paragraph(`${report.period.label} had not ended when this was prepared, so compare it with the full ${hiring ? 'week before' : report.previousLabel} with care.`, 9, AMBER);
  if (run.commentary.summary.trim()) {
    heading('Summary', 20);
    paragraph(run.commentary.summary);
  }

  heading('Key figures', 70);
  const before = (f: ReportFigure) => {
    if (!hiring) return f.previous === null ? `No figure for ${report.previousLabel}` : `${show(f.previous, f.format)} in ${report.previousLabel}`;
    const then = f.moment ? 'a week earlier' : 'the week before';
    return f.previous === null ? `No figure for ${then}` : `${show(f.previous, f.format)} ${then}`;
  };
  const cards: Array<{ name: string; value: string; note: string; unit?: string }> = report.figures.map((f) => ({ name: f.label, value: show(f.value, f.format), note: before(f) }));
  if (workforce) {
    const { openRoles, openPositions } = workforce;
    cards.push({
      name: 'Open roles',
      value: number(openRoles),
      note: `${openPositions !== undefined && openPositions !== openRoles ? `${number(openPositions)} positions · ` : ''}On ${date(report.builtAt)}`,
    });
  } else if (hiring && hiring.openPositions !== null && hiring.openPositions !== report.figures[0]!.value) {
    cards[0]!.unit = `${number(hiring.openPositions)} positions`;
  }
  const gap = 10;
  const cardW = (INNER - gap * 3) / 4;
  for (let i = 0; i < cards.length; i += 4) {
    room(70);
    y -= 66;
    cards.slice(i, i + 4).forEach((c, j) => {
      const x = M + j * (cardW + gap);
      page.drawRectangle({ x, y, width: cardW, height: 58, borderColor: LINE, borderWidth: 1 });
      put(fit(c.name, cardW - 16, 8), x + 8, y + 43, 8, regular, MUTED);
      put(c.value, x + 8, y + 23, 15, bold);
      if (c.unit) put(c.unit, x + 14 + bold.widthOfTextAtSize(safe(c.value), 15), y + 23, 8, regular, MUTED);
      put(fit(c.note, cardW - 16, 7), x + 8, y + 9, 7, regular, MUTED);
    });
  }

  const note = (section: keyof ReportRunView['commentary']['notes']) => {
    const text = run.commentary.notes[section];
    if (text?.trim()) paragraph(text);
  };
  const shown = (section: ReportRunView['hiddenSections'][number]) => !run.hiddenSections.includes(section);

  // ── Candidates by stage ──
  const or = (n: number | null) => (n === null ? '-' : number(n));
  if (hiring?.stages && shown('stages')) {
    heading('Candidates by stage', 90);
    note('stages');
    const most = Math.max(1, ...hiring.stages.map((s) => s.count));
    const row = table([{ name: 'Stage', x: 0, width: 170 }], hiring.comparedAt ? ['Active', 'A week earlier'] : ['Active'], 80);
    for (const s of hiring.stages) {
      row([s.stage, number(s.count), ...(hiring.comparedAt ? [or(s.previous)] : [])]);
      if (s.count) page.drawRectangle({ x: M + 180, y: y + 0.5, width: (170 * s.count) / most, height: 6, color: TEAL });
    }
    y -= 4;
    paragraph(`Active applications for open roles on ${date(hiring.countedAt)}${hiring.comparedAt ? `, and on ${date(hiring.comparedAt)}` : ''}.`, 8, MUTED);
  }

  // ── Open roles ──
  if (hiring && shown('roles') && hiring.roles?.length !== 0) {
    heading('Open roles', 90);
    note('roles');
    if (hiring.roles) {
      const row = table([{ name: 'Role', x: 0, width: 178 }, { name: 'Department', x: 188, width: 115 }], ['Positions', 'Days open', 'New', 'Active'], 48);
      for (const r of hiring.roles) row([r.title, r.department ?? '', number(r.positions), or(r.daysOpen), or(r.newApplications), or(r.active)], r.active === 0 ? bold : regular);
      y -= 4;
      const open = report.figures[0]!.value ?? 0;
      paragraph(
        `${open > hiring.roles.length ? `The first ${hiring.roles.length} of ${number(open)} open roles. ` : ''}New: applications that came in during the week. Active: candidates in the pipeline. Roles with no active candidates come first, in bold.`,
        8,
        MUTED,
      );
    } else paragraph('Koora keeps only the totals of past weeks, so the roles that were open are not listed.', 9, MUTED);
  }

  // ── Trend ──
  if (workforce && shown('trend') && workforce.trend.length) {
    const bars = (title: string, series: Array<{ name: string; color: RGB; values: number[] }>) => {
      const height = 96;
      room(height + 44);
      y -= 18;
      put(title, M, y, 9, bold);
      let right = M + INNER;
      if (series.length > 1) {
        for (const s of [...series].reverse()) {
          right -= regular.widthOfTextAtSize(s.name, 8);
          put(s.name, right, y, 8, regular, MUTED);
          right -= 11;
          page.drawRectangle({ x: right, y, width: 7, height: 7, color: s.color });
          right -= 12;
        }
      }
      y -= height + 14;
      const max = Math.max(1, ...series.flatMap((s) => s.values));
      const slot = INNER / workforce.trend.length;
      const barW = Math.min(22, (slot - 8) / series.length - 2);
      page.drawLine({ start: { x: M, y }, end: { x: M + INNER, y }, thickness: 0.75, color: LINE });
      workforce.trend.forEach((t, i) => {
        const left = M + i * slot + (slot - series.length * (barW + 2) + 2) / 2;
        series.forEach((s, j) => {
          const value = s.values[i]!;
          const h = (value / max) * (height - 12);
          if (h > 0) page.drawRectangle({ x: left + j * (barW + 2), y, width: barW, height: h, color: s.color });
          const text = number(value);
          if (value > 0) put(text, left + j * (barW + 2) + (barW - regular.widthOfTextAtSize(text, 6.5)) / 2, y + h + 2.5, 6.5, regular, MUTED);
        });
        const name = safe(t.label);
        put(name, M + i * slot + (slot - regular.widthOfTextAtSize(name, 7)) / 2, y - 10, 7, regular, MUTED);
      });
      y -= 14;
    };
    heading('Trend', 150);
    note('trend');
    bars('Headcount at the end of each period', [{ name: 'Headcount', color: TEAL, values: workforce.trend.map((t) => t.headcount) }]);
    bars('Hires and leavers', [
      { name: 'Hires', color: TEAL, values: workforce.trend.map((t) => t.hires) },
      { name: 'Leavers', color: AMBER, values: workforce.trend.map((t) => t.leavers) },
    ]);
  }

  // ── Departments ──
  if (workforce && shown('departments') && workforce.departments.length) {
    heading('By department', 70);
    note('departments');
    const row = table([{ name: 'Department', x: 0, width: 180 }], ['Opening', 'Hires', 'Leavers', 'Closing', 'Attrition'], 62);
    const sum = (key: 'hires' | 'leavers') => number(workforce.departments.reduce((n, d) => n + d[key], 0));
    for (const d of workforce.departments) row([d.department, number(d.opening), number(d.hires), number(d.leavers), number(d.closing), show(d.attrition, 'percent')]);
    row(['Total', number(workforce.opening), sum('hires'), sum('leavers'), number(workforce.closing), ''], bold);
    y -= 4;
    paragraph('By the department each person was in when this was prepared. Moves between departments are not recorded.', 8, MUTED);
  }

  // ── Mix ──
  if (workforce && shown('mix')) {
    const mix = (title: string, rows: Array<{ label: string; count: number }>) => {
      if (!rows.length) return;
      room(50);
      y -= 18;
      put(title, M, y, 9, bold);
      for (const r of rows) {
        room(15);
        y -= 14;
        const share = workforce.closing ? r.count / workforce.closing : 0;
        put(fit(r.label, 170, 9), M, y, 9);
        page.drawRectangle({ x: M + 180, y: y + 0.5, width: 220, height: 6, color: LINE });
        if (share > 0) page.drawRectangle({ x: M + 180, y: y + 0.5, width: 220 * Math.min(1, share), height: 6, color: TEAL });
        putRight(`${share > 0 && share < 0.01 ? '<1' : Math.round(share * 100)}%`, M + 440, y, 9, regular, MUTED);
        putRight(number(r.count), M + INNER, y, 9);
      }
    };
    heading('Who works here', 80);
    note('mix');
    mix('Location', workforce.mix.location);
    mix('Employment type', workforce.mix.employmentType.map((r) => ({ ...r, label: typeLabel(r.label) })));
  }

  // ── Method: always there, so every number can be checked ──
  heading('How these numbers are worked out', 40);
  for (const n of report.notes) paragraph(n, 8.5, AMBER);
  for (const f of report.figures) paragraph(`${f.label}: ${f.formula}`, 8.5, MUTED);

  pages.forEach((p, i) => {
    p.drawText(safe(fit(`${organisationName}  |  ${report.title}, ${report.period.label}`, INNER - 60, 7.5)), { x: M, y: 28, size: 7.5, font: regular, color: MUTED });
    const text = `${i + 1} of ${pages.length}`;
    p.drawText(text, { x: M + INNER - regular.widthOfTextAtSize(text, 7.5), y: 28, size: 7.5, font: regular, color: MUTED });
  });
  doc.setTitle(safe(`${report.title}, ${report.period.label}`));
  doc.setAuthor(safe(agency?.name ?? organisationName));
  doc.setCreator('Koora');
  doc.setProducer('Koora');
  doc.setCreationDate(report.builtAt);
  doc.setModificationDate(report.builtAt);
  return doc.save();
}
