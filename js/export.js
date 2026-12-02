/* =========================================================================
 * export.js  ส่งออกตารางเป็น PDF / Excel / CSV / JSON
 * PDF: เรนเดอร์การ์ดตารางด้วย html2canvas แล้ววางลง A4 แนวนอน (รองรับฟอนต์ไทยครบ)
 * Excel: 1 ตาราง ต่อ 1 ชีต พร้อมรวมเซลล์คาบต่อเนื่อง สีวิชา เส้นขอบ
 * ========================================================================= */
(function () {
  'use strict';
  const { libs, download, safeFileName, esc, fmtDate } = window.U;

  /* ---------------- grid -> ตาราง 2 มิติ ---------------- */
  function gridToMatrix(model, g, joiner) {
    const P = model.P;
    const rows = [];
    const merges = [];
    const fills = []; // [r, c, subjectId]
    rows.push([g.title]);
    rows.push([g.subtitle.join('   ')]);
    rows.push([]);
    const header = ['วัน / เวลา'];
    model.periods.forEach(p => header.push(p.isLunch ? `พักกลางวัน${joiner}${p.start}-${p.end}` : `คาบ ${p.no}${joiner}${p.start}-${p.end}`));
    const headerRow = rows.length;
    rows.push(header);
    const firstDayRow = rows.length;
    let lunchCol = -1;
    g.rows.forEach((r, ri) => {
      const row = new Array(P + 1).fill('');
      row[0] = r.day;
      r.cells.forEach(c => {
        const col = c.p + 1;
        if (c.type === 'lunch') { lunchCol = col; if (ri === 0) row[col] = 'พักกลางวัน'; return; }
        if (c.type === 'slot') {
          row[col] = c.lines.filter(Boolean).join(joiner);
          fills.push([rows.length, col, c.subjectId, c.span]);
          if (c.span > 1) merges.push({ s: { r: rows.length, c: col }, e: { r: rows.length, c: col + c.span - 1 } });
        }
      });
      rows.push(row);
    });
    if (lunchCol >= 0 && g.rows.length > 1) merges.push({ s: { r: firstDayRow, c: lunchCol }, e: { r: firstDayRow + g.rows.length - 1, c: lunchCol } });
    const lastDayRow = rows.length - 1;
    rows.push([]);
    const sumHead = rows.length;
    rows.push(g.summary.headers);
    g.summary.rows.forEach(r => rows.push(r));
    rows.push(['รวม', '', '', g.total]);
    const sumEnd = rows.length - 1;
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: P } }, { s: { r: 1, c: 0 }, e: { r: 1, c: P } });
    return { rows, merges, fills, headerRow, firstDayRow, lastDayRow, sumHead, sumEnd, lunchCol };
  }

  /* ---------------- CSV ---------------- */
  function csvCell(v) {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows) { return rows.map(r => r.map(csvCell).join(',')).join('\r\n'); }

  function exportCSV(model, grids, filename) {
    const parts = grids.map(g => toCSV(gridToMatrix(model, g, ' / ').rows));
    download('﻿' + parts.join('\r\n\r\n'), filename + '.csv', 'text/csv;charset=utf-8');
  }
  function reportRows(evaluation) {
    const rows = [['ข้อ', 'เงื่อนไข', 'ประเภท', 'ละเมิด', 'จำนวนครั้ง', 'รายละเอียด']];
    evaluation.rows.forEach(r => rows.push([r.no, r.text, r.kind, r.violated ? 'ใช่' : 'ไม่', r.count, r.details.join('; ')]));
    rows.push([]);
    rows.push(['', 'รวมการละเมิดเงื่อนไขบังคับ', '', '', evaluation.hardCount, '']);
    rows.push(['', 'รวมการละเมิดเงื่อนไขถ้าเป็นไปได้', '', '', evaluation.softCount, '']);
    return rows;
  }
  function exportReportCSV(evaluation, filename) {
    download('﻿' + toCSV(reportRows(evaluation)), filename + '.csv', 'text/csv;charset=utf-8');
  }

  /* ---------------- Excel ---------------- */
  const BORDER = { style: 'thin', color: { rgb: 'C9D4D1' } };
  const BORDERS = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
  function sheetName(name, used) {
    let base = String(name).replace(/[:\\/?*\[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let n = base, i = 2;
    while (used.has(n)) { const suf = ' (' + i++ + ')'; n = base.slice(0, 31 - suf.length) + suf; }
    used.add(n);
    return n;
  }
  function buildSheet(XLSX, model, g) {
    const m = gridToMatrix(model, g, '\n');
    const ws = XLSX.utils.aoa_to_sheet(m.rows);
    ws['!merges'] = m.merges;
    const P = model.P;
    ws['!cols'] = [{ wch: 12 }].concat(model.periods.map(p => ({ wch: p.isLunch ? 7 : 17 })));
    const rowsMeta = [];
    rowsMeta[0] = { hpt: 26 };
    rowsMeta[m.headerRow] = { hpt: 34 };
    for (let r = m.firstDayRow; r <= m.lastDayRow; r++) rowsMeta[r] = { hpt: 58 };
    ws['!rows'] = rowsMeta;
    const set = (r, c, style) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: 's', v: '' };
      ws[ref].s = Object.assign({}, ws[ref].s || {}, style);
    };
    set(0, 0, { font: { bold: true, sz: 15, color: { rgb: '1D2B30' } } });
    set(1, 0, { font: { sz: 11, color: { rgb: '4A5A60' } } });
    for (let c = 0; c <= P; c++) {
      set(m.headerRow, c, { font: { bold: true, sz: 10 }, fill: { fgColor: { rgb: 'E3F0F0' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: BORDERS });
      for (let r = m.firstDayRow; r <= m.lastDayRow; r++) {
        const st = { alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: BORDERS, font: { sz: 10 } };
        if (c === 0) { st.font = { bold: true, sz: 11 }; st.fill = { fgColor: { rgb: 'F4F7F6' } }; }
        if (c === m.lunchCol) { st.fill = { fgColor: { rgb: 'EEF2F1' } }; st.font = { color: { rgb: '6E7E83' }, bold: true }; st.alignment.textRotation = 255; }
        set(r, c, st);
      }
    }
    m.fills.forEach(([r, c, sid, span]) => {
      const [bg] = window.TTRender.colorOf(sid);
      for (let k = 0; k < span; k++) set(r, c + k, { fill: { fgColor: { rgb: bg.replace('#', '') } } });
      set(r, c, { font: { sz: 10, bold: false, color: { rgb: '1D2B30' } } });
    });
    for (let c = 0; c < 4; c++) {
      set(m.sumHead, c, { font: { bold: true }, fill: { fgColor: { rgb: 'F4F7F6' } }, border: BORDERS });
      for (let r = m.sumHead + 1; r <= m.sumEnd; r++) set(r, c, { border: BORDERS, alignment: { horizontal: c === 3 ? 'center' : 'left', vertical: 'center' }, font: r === m.sumEnd ? { bold: true } : {} });
    }
    ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1 };
    return ws;
  }
  async function exportXLSX(model, grids, filename, evaluation) {
    const XLSX = await libs.xlsx();
    const wb = XLSX.utils.book_new();
    const used = new Set();
    grids.forEach(g => XLSX.utils.book_append_sheet(wb, buildSheet(XLSX, model, g), sheetName(g.name, used)));
    if (evaluation) XLSX.utils.book_append_sheet(wb, buildReportSheet(XLSX, evaluation), sheetName('ผลตรวจเงื่อนไข', used));
    XLSX.writeFile(wb, filename + '.xlsx');
  }
  function buildReportSheet(XLSX, evaluation) {
    const rows = reportRows(evaluation);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 6 }, { wch: 70 }, { wch: 14 }, { wch: 9 }, { wch: 12 }, { wch: 80 }];
    for (let c = 0; c < 6; c++) {
      const ref = XLSX.utils.encode_cell({ r: 0, c });
      ws[ref].s = { font: { bold: true }, fill: { fgColor: { rgb: 'E3F0F0' } }, border: BORDERS };
      for (let r = 1; r <= evaluation.rows.length; r++) {
        const rf = XLSX.utils.encode_cell({ r, c });
        if (!ws[rf]) ws[rf] = { t: 's', v: '' };
        const st = { border: BORDERS, alignment: { vertical: 'top', wrapText: c === 1 || c === 5, horizontal: (c === 0 || c === 3 || c === 4) ? 'center' : 'left' } };
        if (c === 3) st.font = { bold: true, color: { rgb: evaluation.rows[r - 1].violated ? 'B4443A' : '2F7D4F' } };
        ws[rf].s = st;
      }
    }
    return ws;
  }
  async function exportReportXLSX(evaluation, filename) {
    const XLSX = await libs.xlsx();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, buildReportSheet(XLSX, evaluation), 'ผลตรวจเงื่อนไข');
    XLSX.writeFile(wb, filename + '.xlsx');
  }

  /* ---------------- JSON ---------------- */
  function gridToJSON(model, g) {
    const slots = [];
    g.rows.forEach(r => r.cells.forEach(c => {
      if (c.type !== 'slot') return;
      const first = model.periods[c.p], last = model.periods[c.p + c.span - 1];
      const base = { day: r.day, start: first.start, end: last.end, periods: Array.from({ length: c.span }, (_, k) => model.periods[c.p + k].no), subject: c.lines[0] };
      if (g.view === 'teacher') Object.assign(base, { groups: c.lines[1], room: c.lines[2] });
      else if (g.view === 'group') Object.assign(base, { teacher: c.lines[1], room: c.lines[2] });
      else Object.assign(base, c.lines.full ? { subject: c.lines.full.subject, teachers: c.lines.full.teachers, groups: c.lines.full.groups } : { teachers: c.lines[1], groups: c.lines[2] });
      slots.push(base);
    }));
    return { type: g.view, name: g.name, title: g.title, totalPeriods: g.total, slots, summary: g.summary.rows.map(r => ({ subject: r[0], detail1: r[1], detail2: r[2], periods: r[3] })) };
  }
  function exportJSON(model, grids, filename, extra) {
    const out = Object.assign({
      system: 'ระบบจัดตารางสอนอัตโนมัติ', term: model.settings.term, generatedAt: new Date().toISOString(),
      timetables: grids.map(g => gridToJSON(model, g))
    }, extra || {});
    download(JSON.stringify(out, null, 2), filename + '.json', 'application/json');
  }

  /* ---------------- PDF ---------------- */
  async function canvasOf(html) {
    const h2c = await libs.html2canvas();
    const stage = document.getElementById('exportStage');
    stage.innerHTML = html;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const canvas = await h2c(stage.firstElementChild, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true, windowWidth: 1400 });
    stage.innerHTML = '';
    return canvas;
  }
  function addCanvas(doc, canvas, first) {
    const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight();
    const margin = 7;
    const maxW = pw - margin * 2, maxH = ph - margin * 2 - 4;
    const ratio = canvas.width / canvas.height;
    let w = maxW, h = w / ratio;
    if (h <= maxH) {
      if (!first) doc.addPage();
      doc.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', margin, margin, w, h, undefined, 'FAST');
      return;
    }
    // สูงเกินหน้า: ถ้าไม่สูงมากให้ย่อ ถ้าสูงมากให้ตัดเป็นหลายหน้า
    if (h <= maxH * 1.35) {
      h = maxH; w = h * ratio;
      if (!first) doc.addPage();
      doc.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', (pw - w) / 2, margin, w, h, undefined, 'FAST');
      return;
    }
    const pxPerMm = canvas.width / maxW;
    const sliceH = Math.floor(maxH * pxPerMm);
    let y = 0, f = first;
    while (y < canvas.height) {
      const hh = Math.min(sliceH, canvas.height - y);
      const c = document.createElement('canvas');
      c.width = canvas.width; c.height = hh;
      c.getContext('2d').drawImage(canvas, 0, y, canvas.width, hh, 0, 0, canvas.width, hh);
      if (!f) doc.addPage();
      doc.addImage(c.toDataURL('image/jpeg', 0.93), 'JPEG', margin, margin, maxW, hh / pxPerMm, undefined, 'FAST');
      y += hh; f = false;
    }
  }
  function pageNumbers(doc) {
    const n = doc.getNumberOfPages();
    const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight();
    doc.setFontSize(8); doc.setTextColor(120);
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.text(`${i} / ${n}`, pw - 10, ph - 4, { align: 'right' }); }
  }
  async function exportPDF(model, grids, filename, onProgress, evaluation) {
    const JsPDF = await libs.jspdf();
    await libs.html2canvas();
    const doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const stamp = fmtDate(new Date());
    for (let i = 0; i < grids.length; i++) {
      if (onProgress) onProgress(i + 1, grids.length);
      const html = `<div>${window.TTRender.cardHTML(model, grids[i], false)}<div class="pdf-foot"><span>ระบบจัดตารางสอนอัตโนมัติ</span><span>พิมพ์เมื่อ ${esc(stamp)}</span></div></div>`;
      const canvas = await canvasOf(html);
      addCanvas(doc, canvas, i === 0);
    }
    if (evaluation) addCanvas(doc, await canvasOf(reportPageHTML(evaluation, model)), grids.length === 0);
    pageNumbers(doc);
    doc.save(filename + '.pdf');
  }
  function reportPageHTML(evaluation, model) {
    return `<div class="tt-card" style="padding:18px 22px">
      <h2 class="tt-title">ผลตรวจเงื่อนไขการจัดตาราง</h2>
      <p class="tt-sub" style="margin-bottom:12px"><span>ภาคเรียนที่ ${esc(model.settings.term || '-')}</span><span>ละเมิดเงื่อนไขบังคับ ${evaluation.hardCount} ครั้ง</span><span>ละเมิดเงื่อนไขถ้าเป็นไปได้ ${evaluation.softCount} ครั้ง</span></p>
      ${window.TTRender.reportHTML(evaluation).replace(/<details>[\s\S]*?<\/details>/g, '')}
    </div>`;
  }
  async function exportReportPDF(evaluation, model, filename) {
    const JsPDF = await libs.jspdf();
    const doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    addCanvas(doc, await canvasOf(reportPageHTML(evaluation, model)), true);
    pageNumbers(doc);
    doc.save(filename + '.pdf');
  }

  window.TTExport = {
    exportCSV, exportXLSX, exportJSON, exportPDF,
    exportReportCSV, exportReportXLSX, exportReportPDF,
    gridToMatrix, gridToJSON, safeFileName
  };
})();
