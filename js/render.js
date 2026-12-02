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
        if (idx.room[e.roomId]) {
          // สถานที่โล่ง (สนาม) มีหลายกิจกรรมพร้อมกันได้ เก็บไว้ทุกรายการ ไม่ทับกัน
          const cur = idx.room[e.roomId][s];
          if (cur && cur.ei !== ei) cur.all.push(e);
          else if (!cur) idx.room[e.roomId][s] = { ei, e, all: [e] };
        }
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
    const list = c.all && c.all.length ? c.all : [c.e];
    const mem = list.flatMap(e => e.members);
    const tNames = Array.from(new Set(mem.map(m => m.teacherId))).map(t => model.teachers[t] ? model.teachers[t].name : '-');
    const gNames = mem.map(m => model.groups[m.groupId].name);
    if (list.length === 1) return [subName, tNames.join(', '), gNames.join(', ')];
    // หลายกิจกรรมพร้อมกัน (เช่น ลูกเสือทุกระดับที่สนาม): ย่อให้สั้นเท่าช่องอื่น รายละเอียดเต็มอยู่ใน tooltip และตารางสรุป
    const subNames = Array.from(new Set(list.map(e => { const sb = model.subjects[e.subjectId]; return sb.code ? `${sb.code} ${sb.name}` : sb.name; })));
    const lvRe = /^(.*?)\s*(ปวช|ปวส|ม)\.?\s*(\d+)(?:\/\d+)?$/;
    const range = (nums) => { const u = Array.from(new Set(nums)).sort((x, y) => x - y); const contig = u.every((n, i) => i === 0 || n === u[i - 1] + 1); return u.length > 1 && contig ? `${u[0]}-${u[u.length - 1]}` : u.join(','); };
    let label = subNames.join(', ');
    const sp = subNames.map(n => n.match(lvRe));
    if (sp.every(m => m && m[1] === sp[0][1] && m[2] === sp[0][2])) label = `${sp[0][1]} ${sp[0][2]}.${range(sp.map(m => +m[3]))}`;
    const gp = gNames.map(n => n.match(/^(ปวช|ปวส|ม)\.?\s*(\d+)/));
    const gLabel = gp.every(m => m && m[1] === gp[0][1]) ? `${gp[0][1]}.${range(gp.map(m => +m[2]))} (${gNames.length} กลุ่ม)` : `${gNames.length} กลุ่มเรียน`;
    const allAdv = list.every(e => model.subjects[e.subjectId].advisorOnly);
    const tLabel = `${allAdv ? 'ครูที่ปรึกษา' : 'ครู'} ${tNames.length} คน`;
    const out = [label, tLabel, gLabel];
    out.full = { subject: subNames.join(', '), teachers: tNames.join(', '), groups: gNames.join(', ') };
    return out;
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
      if (view === 'room' && c.all && c.all.length > 1) {
        // หลายกิจกรรมพร้อมกันในสถานที่โล่ง: สรุปแยกตามแต่ละวิชา
        c.all.forEach(e => {
          const l = cellLines(model, view, { e, all: [e] });
          const key = e.subjectId + '|' + l[1] + '|' + l[2];
          if (!agg.has(key)) agg.set(key, { subjectId: e.subjectId, l1: l[1], l2: l[2], rooms: new Set(), count: 0 });
          agg.get(key).count++;
        });
        continue;
      }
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
        const tip = c.lines.full ? ` title="${esc(c.lines.full.subject + '\nครู: ' + c.lines.full.teachers + '\nกลุ่ม: ' + c.lines.full.groups)}"` : '';
        h += `<td colspan="${c.span}"><div class="slot"${tip} style="--c-bg:${bg};--c-bd:${bd}">` +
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


  /* ---------------- แดชบอร์ดตัวชี้วัด ---------------- */
  function metrics(model, entries) {
    const { D, P, periods } = model;
    const S = D * P;
    const teachIdx = periods.filter(p => !p.isLunch).map(p => p.index);
    const softIdx = periods.filter(p => !p.isLunch && !p.late).map(p => p.index);

    // คาบที่ต้องจัด และคาบที่จัดได้จริง
    const placed = new Array(model.reqs.length).fill(0);
    entries.forEach(e => e.members.forEach(m => { placed[m.reqId] += e.len; }));
    const required = model.reqs.reduce((a, r) => a + r.periods, 0);
    const placedTotal = placed.reduce((a, b, i) => a + Math.min(b, model.reqs[i].periods), 0);
    const missing = model.reqs.map((r, i) => ({ r, miss: r.periods - placed[i] })).filter(x => x.miss > 0)
      .map(x => ({ group: model.groups[x.r.groupId].name, subject: model.subjects[x.r.subjectId].name, miss: x.miss }));

    // การชนกัน (นับจากตารางจริง แยกจากผลตรวจเงื่อนไข)
    const occ = (n) => Array.from({ length: n }, () => Array.from({ length: S }, () => new Set()));
    const tOcc = occ(model.teachers.length), gOcc = occ(model.groups.length), rOcc = occ(model.rooms.length);
    entries.forEach((e, ei) => {
      for (let k = 0; k < e.len; k++) {
        const s = e.day * P + e.start + k;
        if (rOcc[e.roomId]) rOcc[e.roomId][s].add(ei);
        e.members.forEach(m => {
          if (gOcc[m.groupId]) gOcc[m.groupId][s].add(ei);
          if (m.teacherId >= 0 && tOcc[m.teacherId]) tOcc[m.teacherId][s].add(ei);
        });
      }
    });
    const clashes = (arr, roomMode) => arr.reduce((a, slots, id) => a + slots.reduce((b, set) => {
      if (set.size < 2) return b;
      if (roomMode && model.rooms[id].open) {
        const solo = Array.from(set).filter(ei => !model.subjects[entries[ei].subjectId].combined).length;
        return b + Math.max(0, solo + (set.size - solo > 0 ? 1 : 0) - 1);
      }
      return b + set.size - 1;
    }, 0), 0);
    const conflicts = { teacher: clashes(tOcc), group: clashes(gOcc), room: clashes(rOcc, true) };

    // ภาระสอนรายครู
    const softCap = softIdx.length * D;
    const teachers = model.teachers.map((t, i) => {
      let total = 0, late = 0, maxDay = 0, days = 0;
      for (let d = 0; d < D; d++) {
        let n = 0;
        teachIdx.forEach(pi => { if (tOcc[i][d * P + pi].size) { n++; if (periods[pi].late) late++; } });
        total += n; if (n) days++; if (n > maxDay) maxDay = n;
      }
      return { name: t.name, dept: t.dept, total, late, maxDay, days, pct: softCap ? total / softCap : 0 };
    });

    // อัตราการใช้ห้อง (เทียบกับคาบที่ห้องว่างให้ใช้ ก่อนเวลาเลิกเรียน)
    const rooms = model.rooms.map((r, i) => {
      const un = new Set(r.unavail);
      let avail = 0, used = 0, late = 0;
      for (let d = 0; d < D; d++) {
        teachIdx.forEach(pi => {
          const s = d * P + pi, busy = rOcc[i][s].size > 0;
          if (!periods[pi].late && !un.has(s)) { avail++; if (busy) used++; }
          else if (busy) late++;
        });
      }
      return { name: r.name, type: r.type, used, avail, late, pct: avail ? used / avail : 0 };
    });

    // กลุ่มเรียน
    const groups = model.groups.map((g, i) => {
      let total = 0, late = 0;
      for (let s = 0; s < S; s++) if (gOcc[i][s].size && !periods[s % P].isLunch) { total++; if (periods[s % P].late) late++; }
      return { name: g.name, total, need: g.totalPeriods || 0, late };
    });

    const avg = (arr, k) => arr.length ? arr.reduce((a, x) => a + x[k], 0) / arr.length : 0;
    return {
      required, placedTotal, missing, conflicts, teachers, rooms, groups,
      roomAvg: avg(rooms.filter(r => r.avail), 'pct'),
      teacherAvg: avg(teachers, 'total'),
      lateTotal: groups.reduce((a, g) => a + g.late, 0)
    };
  }

  function dashboardHTML(model, entries, ev) {
    const m = metrics(model, entries);
    const pct = (x) => Math.round(x * 100) + '%';
    const conflictsAll = m.conflicts.teacher + m.conflicts.group + m.conflicts.room;
    const card = (k, v, sub, bad) => `<div class="rs-card ${bad === undefined ? '' : (bad ? 'bad' : 'good')}"><div class="k">${esc(k)}</div><div class="v">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    const bar = (x, cls) => `<span class="bar ${cls || ''}"><span style="width:${Math.min(100, Math.round(x * 100))}%"></span></span>`;
    let h = `<div class="dash">`;
    h += `<div class="result-summary">` +
      card('คาบที่จัดแล้ว', `${m.placedTotal} / ${m.required}`, m.missing.length ? `ยังไม่ได้จัด ${m.required - m.placedTotal} คาบ` : 'ครบทุกคาบ', m.required !== m.placedTotal) +
      card('การชนกันของคาบ/ห้อง', `${conflictsAll} ครั้ง`, `ครู ${m.conflicts.teacher}, กลุ่ม ${m.conflicts.group}, ห้อง ${m.conflicts.room}`, conflictsAll > 0) +
      card('ละเมิดเงื่อนไข', `${ev.hardCount + ev.softCount} ครั้ง`, `บังคับ ${ev.hardCount}, ถ้าเป็นไปได้ ${ev.softCount}`, ev.hardCount + ev.softCount > 0) +
      card('อัตราการใช้ห้องเฉลี่ย', pct(m.roomAvg), `คาบเรียนหลังเวลาเลิก ${m.lateTotal} คาบ`) +
      `</div>`;
    if (m.missing.length) {
      h += `<div class="panel dash-block"><h3>คาบที่ยังไม่ได้จัด</h3><table class="dash-table"><thead><tr><th>กลุ่มเรียน</th><th>รายวิชา</th><th class="num">ขาด (คาบ)</th></tr></thead><tbody>` +
        m.missing.map(x => `<tr><td>${esc(x.group)}</td><td>${esc(x.subject)}</td><td class="num">${x.miss}</td></tr>`).join('') + `</tbody></table></div>`;
    }
    h += `<div class="dash-grid">`;
    h += `<div class="panel dash-block"><h3>ภาระสอนรายครู</h3><p class="hint">คาบสอนต่อสัปดาห์ เทียบกับคาบที่สอนได้ก่อนเวลาเลิกเรียน เฉลี่ย ${m.teacherAvg.toFixed(1)} คาบต่อคน</p>
      <table class="dash-table"><thead><tr><th>ครู</th><th class="num">คาบ/สัปดาห์</th><th class="num">วันที่สอน</th><th class="num">สูงสุด/วัน</th><th class="w-bar">สัดส่วนภาระ</th></tr></thead><tbody>` +
      m.teachers.slice().sort((a, b) => b.total - a.total).map(t => `<tr><td>${esc(t.name)}${t.dept ? `<small> ${esc(t.dept)}</small>` : ''}</td><td class="num">${t.total}</td><td class="num">${t.days}/${model.D}</td><td class="num">${t.maxDay}</td><td>${bar(t.pct)} <span class="pct">${pct(t.pct)}</span></td></tr>`).join('') +
      `</tbody></table></div>`;
    h += `<div class="panel dash-block"><h3>อัตราการใช้ห้อง</h3><p class="hint">คาบที่ใช้ เทียบกับคาบที่ห้องเปิดให้ใช้ก่อนเวลาเลิกเรียน</p>
      <table class="dash-table"><thead><tr><th>ห้อง</th><th class="num">ใช้/ว่างให้ใช้</th><th class="w-bar">อัตราการใช้</th></tr></thead><tbody>` +
      m.rooms.slice().sort((a, b) => b.pct - a.pct).map(r => `<tr><td>${esc(r.name)}<small> ${esc(r.type)}</small></td><td class="num">${r.used}/${r.avail}</td><td>${bar(r.pct, r.pct > 0.9 ? 'hot' : '')} <span class="pct">${pct(r.pct)}</span></td></tr>`).join('') +
      `</tbody></table></div>`;
    h += `</div>`;
    h += `<div class="panel dash-block"><h3>คาบเรียนรายกลุ่ม</h3><table class="dash-table"><thead><tr><th>กลุ่มเรียน</th><th class="num">จัดแล้ว</th><th class="num">ต้องเรียน</th><th class="num">หลังเวลาเลิก</th></tr></thead><tbody>` +
      m.groups.map(g => `<tr><td>${esc(g.name)}</td><td class="num">${g.total}</td><td class="num">${g.need}</td><td class="num">${g.late}</td></tr>`).join('') + `</tbody></table></div>`;
    h += `</div>`;
    return h;
  }

  window.TTRender = { metrics, dashboardHTML, buildIndex, grid, cardHTML, tableHTML, reportHTML, entityList, colorOf, VIEW_LABEL };
})();
