/* =========================================================================
 * render.js  สร้างโครงตาราง (grid) สำหรับแสดงผลและส่งออก
 * มุมมอง: teacher (ครู 1 คน ต่อ 1 ตาราง), group (กลุ่มเรียน), room (ห้องเรียน)
 * ========================================================================= */
(function () {
  'use strict';
  const { esc } = window.U;

  const PALETTE = [
    ['#E3F0F0', '#1F6F78'], ['#FBF1DC', '#C08A22'], ['#E8EEF9', '#4565A8'], ['#F6E6EA', '#A8566A'],
    ['#E6F3E9', '#3E8A57'], ['#EFE8F6', '#7457A3'], ['#FCEBE2', '#C2693F'], ['#E5F1F7', '#2F7EA3'],
    ['#F1F2E1', '#7F8530'], ['#F3E6F1', '#9A4E8C'], ['#E9EDEE', '#5B6E74'], ['#FFF0E6', '#B5622E'],
    ['#E2F2EF', '#2C8573'], ['#F5EBE0', '#8E6A3E']
  ];
  const colorOf = (subjectId) => PALETTE[subjectId % PALETTE.length];

  const VIEW_LABEL = { teacher: 'ตารางสอน', group: 'ตารางเรียน', room: 'ตารางการใช้ห้องเรียน' };

  function buildIndex(model, entries) {
    const S = model.D * model.P;
    const idx = {
      group: model.groups.map(() => new Array(S).fill(null)),
      teacher: model.teachers.map(() => new Array(S).fill(null)),
      room: model.rooms.map(() => new Array(S).fill(null))
    };
    entries.forEach((e, ei) => {
      for (let k = 0; k < e.len; k++) {
        const s = e.day * model.P + e.start + k;
        if (idx.room[e.roomId]) idx.room[e.roomId][s] = { ei, e };
        e.members.forEach(m => {
          if (idx.group[m.groupId]) idx.group[m.groupId][s] = { ei, e, m };
          if (m.teacherId >= 0 && idx.teacher[m.teacherId]) {
            const cur = idx.teacher[m.teacherId][s];
            if (cur && cur.ei === ei) cur.groups.push(m.groupId);
            else idx.teacher[m.teacherId][s] = { ei, e, groups: [m.groupId] };
          }
        });
      }
    });
    return idx;
  }

  function entityList(model, view) {
    if (view === 'teacher') return model.teachers.map(t => ({ id: t.id, name: t.name }));
    if (view === 'group') return model.groups.map(g => ({ id: g.id, name: g.name }));
    return model.rooms.map(r => ({ id: r.id, name: r.name }));
  }

  function cellLines(model, view, c) {
    const sub = model.subjects[c.e.subjectId];
    const room = model.rooms[c.e.roomId];
    const subName = sub.code ? `${sub.code} ${sub.name}` : sub.name;
    if (view === 'teacher') {
      const gs = c.groups.map(g => model.groups[g].name).join(', ');
      return [subName, gs, room ? room.name : ''];
    }
    if (view === 'group') {
      const t = model.teachers[c.m.teacherId];
      return [subName, t ? t.name : '-', room ? room.name : ''];
    }
    const ts = Array.from(new Set(c.e.members.map(m => m.teacherId))).map(t => model.teachers[t] ? model.teachers[t].name : '-').join(', ');
    const gs = c.e.members.map(m => model.groups[m.groupId].name).join(', ');
    return [subName, ts, gs];
  }

  function grid(model, idx, view, id) {
    const { D, P, periods } = model;
    const arr = idx[view][id];
    const entity = entityList(model, view).find(x => x.id === id);
    const rows = [];
    for (let d = 0; d < D; d++) {
      const cells = [];
      let p = 0;
      while (p < P) {
        const per = periods[p];
        if (per.isLunch) { cells.push({ type: 'lunch', span: 1, p }); p++; continue; }
        const c = arr[d * P + p];
        if (!c) { cells.push({ type: 'empty', span: 1, p, late: per.late }); p++; continue; }
        const lines = cellLines(model, view, c);
        const key = c.e.subjectId + '|' + lines.join('|');
        let span = 1;
        while (p + span < P && !periods[p + span].isLunch && periods[p + span].session === per.session) {
          const n = arr[d * P + p + span];
          if (!n) break;
          const nk = n.e.subjectId + '|' + cellLines(model, view, n).join('|');
          if (nk !== key) break;
          span++;
        }
        cells.push({ type: 'slot', span, p, lines, subjectId: c.e.subjectId, late: per.late });
        p += span;
      }
      rows.push({ day: model.days[d], cells });
    }

    // สรุปท้ายตาราง
    const agg = new Map();
    let total = 0;
    for (let s = 0; s < D * P; s++) {
      const c = arr[s];
      if (!c) continue;
      total++;
      const lines = cellLines(model, view, c);
      const key = c.e.subjectId + '|' + lines[1] + '|' + (view === 'room' ? lines[2] : '');
      if (!agg.has(key)) agg.set(key, { subjectId: c.e.subjectId, l1: lines[1], l2: view === 'room' ? lines[2] : '', rooms: new Set(), count: 0 });
      const a = agg.get(key);
      a.count++;
      if (view !== 'room' && model.rooms[c.e.roomId]) a.rooms.add(model.rooms[c.e.roomId].name);
    }
    const sumRows = Array.from(agg.values()).sort((a, b) => a.subjectId - b.subjectId || a.l1.localeCompare(b.l1, 'th'));
    let headers, body;
    const subName = (sid) => { const s = model.subjects[sid]; return s.code ? `${s.code} ${s.name}` : s.name; };
    if (view === 'teacher') {
      headers = ['รายวิชา', 'กลุ่มเรียน', 'ห้องเรียน', 'คาบ/สัปดาห์'];
      body = sumRows.map(r => [subName(r.subjectId), r.l1, Array.from(r.rooms).join(', '), r.count]);
    } else if (view === 'group') {
      headers = ['รายวิชา', 'ครูผู้สอน', 'ห้องเรียน', 'คาบ/สัปดาห์'];
      body = sumRows.map(r => [subName(r.subjectId), r.l1, Array.from(r.rooms).join(', '), r.count]);
    } else {
      headers = ['รายวิชา', 'ครูผู้สอน', 'กลุ่มเรียน', 'คาบ/สัปดาห์'];
      body = sumRows.map(r => [subName(r.subjectId), r.l1, r.l2, r.count]);
    }
    const teachable = periods.filter(p => !p.isLunch).length * D;
    const subtitle = [`ภาคเรียนที่ ${model.settings.term || '-'}`];
    if (view === 'teacher') { const t = model.teachers[id]; if (t.dept) subtitle.push(`แผนก${t.dept}`); subtitle.push(`สอนรวม ${total} คาบ/สัปดาห์`); }
    if (view === 'group') { const g = model.groups[id]; const adv = g.advisor !== null ? model.teachers[g.advisor] : null; if (adv) subtitle.push(`ครูที่ปรึกษา ${adv.name}`); subtitle.push(`เรียนรวม ${total} คาบ/สัปดาห์`); }
    if (view === 'room') { const r = model.rooms[id]; if (r.type) subtitle.push(`ประเภท ${r.type}`); subtitle.push(`ใช้งาน ${total} จาก ${teachable} คาบ`); }

    return {
      view, id, name: entity.name,
      title: `${VIEW_LABEL[view]} ${entity.name}`,
      subtitle, rows, total,
      summary: { headers, rows: body, footer: ['รวม', '', '', total], colors: sumRows.map(r => r.subjectId) }
    };
  }

  function headerHTML(model) {
    let h = '<thead><tr><th class="corner" scope="col">วัน / เวลา</th>';
    model.periods.forEach(p => {
      if (p.isLunch) h += `<th class="lunch-h" scope="col"><span class="ptime">${p.start}-${p.end}</span></th>`;
      else h += `<th scope="col" class="${p.late ? 'late' : ''}"><span class="pno">คาบ ${p.no}</span><span class="ptime">${p.start}-${p.end}</span></th>`;
    });
    return h + '</tr></thead>';
  }

  function colgroup(model) {
    let h = '<colgroup><col style="width:92px">';
    model.periods.forEach(p => { h += p.isLunch ? '<col style="width:46px">' : '<col>'; });
    return h + '</colgroup>';
  }

  function tableHTML(model, g) {
    let h = `<table class="tt" aria-label="${esc(g.title)}">${colgroup(model)}${headerHTML(model)}<tbody>`;
    g.rows.forEach((r, ri) => {
      h += `<tr><th class="day" scope="row">${esc(r.day)}</th>`;
      r.cells.forEach(c => {
        if (c.type === 'lunch') {
          if (ri === 0) h += `<td class="lunch" rowspan="${g.rows.length}"><span>พักกลางวัน</span></td>`;
          return;
        }
        if (c.type === 'empty') { h += `<td class="${c.late ? 'late-cell' : ''}"></td>`; return; }
        const [bg, bd] = colorOf(c.subjectId);
        h += `<td colspan="${c.span}"><div class="slot" style="--c-bg:${bg};--c-bd:${bd}">` +
          `<span class="s-sub">${esc(c.lines[0])}</span>` +
          (c.lines[1] ? `<span class="s-line">${esc(c.lines[1])}</span>` : '') +
          (c.lines[2] ? `<span class="s-line">${esc(c.lines[2])}</span>` : '') +
          `</div></td>`;
      });
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }

  function summaryHTML(g) {
    const s = g.summary;
    let h = '<div class="tt-summary"><table><thead><tr>' + s.headers.map((x, i) => `<th${i === 3 ? ' style="text-align:center"' : ''}>${esc(x)}</th>`).join('') + '</tr></thead><tbody>';
    s.rows.forEach((r, i) => {
      const [bg, bd] = colorOf(s.colors[i]);
      h += `<tr><td><span class="swatch" style="background:${bg};border-color:${bd}"></span>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td class="c">${r[3]}</td></tr>`;
    });
    if (!s.rows.length) h += '<tr><td colspan="4" style="color:var(--ink-3)">ไม่มีคาบในตารางนี้</td></tr>';
    h += `</tbody><tfoot><tr><td>รวม</td><td></td><td></td><td class="c">${g.total}</td></tr></tfoot></table></div>`;
    return h;
  }

  function cardHTML(model, g, withActions) {
    const actions = withActions ? `<div class="tt-actions">
        <button type="button" class="btn btn-primary btn-sm" data-export="pdf" data-view="${g.view}" data-id="${g.id}">PDF</button>
        <button type="button" class="btn btn-secondary btn-sm" data-export="xlsx" data-view="${g.view}" data-id="${g.id}">Excel</button>
        <button type="button" class="btn btn-secondary btn-sm" data-export="csv" data-view="${g.view}" data-id="${g.id}">CSV</button>
        <button type="button" class="btn btn-secondary btn-sm" data-export="json" data-view="${g.view}" data-id="${g.id}">JSON</button>
      </div>` : '';
    return `<article class="tt-card" data-view="${g.view}" data-id="${g.id}">
      <div class="tt-card-head">
        <div><h2 class="tt-title">${esc(g.title)}</h2><p class="tt-sub">${g.subtitle.map(s => `<span>${esc(s)}</span>`).join('')}</p></div>
        ${actions}
      </div>
      <div class="tt-scroll">${tableHTML(model, g)}</div>
      ${summaryHTML(g)}
    </article>`;
  }

  function reportHTML(evaluation, opts) {
    const o = opts || {};
    let h = `<div class="table-wrap"><table class="report-table"><thead><tr>
      <th>ข้อ</th><th>เงื่อนไข</th><th>ประเภท</th><th style="text-align:center">ละเมิด</th><th style="text-align:center">จำนวนครั้ง</th>
    </tr></thead><tbody>`;
    evaluation.rows.forEach(r => {
      const det = r.details.length ? `<details><summary>ดูรายละเอียด ${r.details.length + r.moreDetails} รายการ</summary><ul>${r.details.map(d => `<li>${esc(d)}</li>`).join('')}${r.moreDetails ? `<li>และอีก ${r.moreDetails} รายการ</li>` : ''}</ul></details>` : '';
      h += `<tr>
        <td class="no">${r.no}</td>
        <td>${esc(r.text)}${det}</td>
        <td><span class="kind ${r.hard ? 'hard' : 'soft'}">${r.kind}</span></td>
        <td style="text-align:center"><span class="yn ${r.violated ? 'yes' : 'no'}">${r.violated ? 'ใช่' : 'ไม่'}</span></td>
        <td class="cnt">${r.count}</td>
      </tr>`;
    });
    h += '</tbody></table></div>';
    if (o.withExport) h += `<div class="report-foot">
      <button type="button" class="btn btn-primary btn-sm" data-export-report="pdf">PDF</button>
      <button type="button" class="btn btn-secondary btn-sm" data-export-report="xlsx">Excel</button>
      <button type="button" class="btn btn-secondary btn-sm" data-export-report="csv">CSV</button>
      <button type="button" class="btn btn-secondary btn-sm" data-export-report="json">JSON</button></div>`;
    return h;
  }

  window.TTRender = { buildIndex, grid, cardHTML, tableHTML, reportHTML, entityList, colorOf, VIEW_LABEL };
})();
