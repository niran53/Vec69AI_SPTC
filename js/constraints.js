/* =========================================================================
 * constraints.js
 * ตรวจผลตารางกับเงื่อนไขทั้ง 21 ข้อ แบบอิสระจากตัวจัดตาราง
 * entries: [{ subjectId, day, start, len, roomId, members:[{groupId, teacherId, reqId}] }]
 * ใช้ได้ทั้งใน Web Worker, หน้าเว็บ และ Node
 * ========================================================================= */
(function (root) {
  'use strict';

  function clean(v) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim(); }

  function subjLabel(name) {
    return /^วิชา/.test(name) ? name : 'วิชา' + name;
  }

  /** รวมชื่อวิชาที่ขึ้นต้นเหมือนกันให้สั้นลง เช่น "วิชาลูกเสือ ปวช.1, ปวช.2, ปวช.3" */
  function joinNames(subs) {
    const names = subs.map(s => subjLabel(s.name));
    if (names.length < 2) return names.join(', ');
    const parts = names.map(n => n.split(' '));
    const head = parts[0][0];
    if (parts.every(p => p.length === 2 && p[0] === head)) return head + ' ' + parts.map(p => p[1]).join(', ');
    return names.join(', ');
  }

  /** จัดกลุ่มรายวิชาตามค่าที่กำหนด แล้วย่อชื่อในแต่ละกลุ่ม */
  function groupBy(subs, keyFn) {
    const order = [], map = {};
    subs.forEach(s => {
      const k = keyFn(s) || '-';
      if (!map[k]) { map[k] = []; order.push(k); }
      map[k].push(s);
    });
    return order.map(k => [k, joinNames(map[k])]);
  }

  function evaluate(model, entries) {
    const { D, P, periods, teachers, groups, rooms, subjects, reqs } = model;
    const S = D * P;
    const G = groups.length, T = teachers.length, R = rooms.length;
    const fmtSlot = (s) => {
      const d = Math.floor(s / P), p = s % P;
      return `${model.days[d]} ${periods[p].start}-${periods[p].end}`;
    };

    // ตารางการใช้งานต่อช่อง
    const gCells = Array.from({ length: G * S }, () => []);
    const tCells = Array.from({ length: T * S }, () => []);
    const rCells = Array.from({ length: R * S }, () => []);
    const reqSlots = reqs.map(() => []);
    const reqTeachers = reqs.map(() => new Set());
    const reqRooms = reqs.map(() => []);

    entries.forEach((e, ei) => {
      for (let k = 0; k < e.len; k++) {
        const p = e.start + k;
        if (p >= P) continue;
        const s = e.day * P + p;
        if (e.roomId !== null && e.roomId !== undefined && e.roomId >= 0) rCells[e.roomId * S + s].push(ei);
        const tSeen = new Set();
        for (const m of e.members) {
          gCells[m.groupId * S + s].push({ ei, subjectId: e.subjectId, teacherId: m.teacherId, roomId: e.roomId });
          if (m.teacherId !== null && m.teacherId >= 0 && !tSeen.has(m.teacherId)) {
            tSeen.add(m.teacherId);
            tCells[m.teacherId * S + s].push({ ei, subjectId: e.subjectId, groups: e.members.filter(x => x.teacherId === m.teacherId).map(x => x.groupId) });
          }
          if (m.reqId !== undefined && m.reqId !== null && reqs[m.reqId]) {
            reqSlots[m.reqId].push(s);
            if (m.teacherId !== null && m.teacherId >= 0) reqTeachers[m.reqId].add(m.teacherId);
            reqRooms[m.reqId].push({ s, roomId: e.roomId });
          }
        }
      }
    });

    const rows = [];
    const add = (no, text, hard, count, details) => rows.push({
      no, text, kind: hard ? 'บังคับ' : 'ถ้าเป็นไปได้', hard, violated: count > 0, count, details: details.slice(0, 60), moreDetails: Math.max(0, details.length - 60)
    });

    const gName = (g) => groups[g] ? groups[g].name : '?';
    const tName = (t) => teachers[t] ? teachers[t].name : '?';
    const sName = (s) => subjects[s] ? subjects[s].name : '?';

    /* 1. จัดวิชาครบตามจำนวน */
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        const got = reqSlots[i].length;
        if (got !== r.periods) {
          c += Math.abs(r.periods - got);
          d.push(`${gName(r.groupId)} วิชา ${sName(r.subjectId)} จัดได้ ${got}/${r.periods} คาบ`);
        }
      });
      add(1, 'ต้องจัดวิชาของแต่ละกลุ่มเรียนให้ครบตามจำนวนที่ระบุในแผนการเรียน', true, c, d);
    }
    /* 2. เรียนกับครูที่สอนได้ */
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        reqTeachers[i].forEach(t => {
          if (!r.teachers.includes(t)) { c++; d.push(`${gName(r.groupId)} วิชา ${sName(r.subjectId)} สอนโดย ${tName(t)} ซึ่งไม่ได้กำหนดให้สอนวิชานี้`); }
        });
      });
      add(2, 'รายวิชาที่เรียนต้องเรียนกับครูที่กำหนดไว้ว่าสอนได้เท่านั้น', true, c, d);
    }
    /* 3. ครูคนเดียวตลอดทั้งวิชา */
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        if (reqTeachers[i].size > 1) {
          c += reqTeachers[i].size - 1;
          d.push(`${gName(r.groupId)} วิชา ${sName(r.subjectId)} มีครู ${Array.from(reqTeachers[i]).map(tName).join(', ')}`);
        }
      });
      add(3, 'นักเรียนกลุ่มเดิมต้องเรียนกับครูคนเดียวตลอดทั้งวิชา', true, c, d);
    }
    /* 4. กลุ่มเรียนไม่เรียนซ้อน */
    {
      let c = 0; const d = [];
      for (let g = 0; g < G; g++) for (let s = 0; s < S; s++) {
        const cell = gCells[g * S + s];
        const ents = new Set(cell.map(x => x.ei));
        if (ents.size > 1) { c += ents.size - 1; d.push(`${gName(g)} ${fmtSlot(s)} มี ${ents.size} วิชาซ้อนกัน`); }
      }
      add(4, 'นักเรียนแต่ละกลุ่มห้ามเรียนมากกว่า 1 วิชาในช่วงเวลาเดียวกัน', true, c, d);
    }
    /* 5-6. ครูไม่สอนซ้อน */
    {
      let c5 = 0, c6 = 0; const d5 = [], d6 = [];
      for (let t = 0; t < T; t++) for (let s = 0; s < S; s++) {
        const cell = tCells[t * S + s];
        if (cell.length <= 1) continue;
        const subs = new Set(cell.map(x => x.subjectId));
        const grps = new Set(); cell.forEach(x => x.groups.forEach(g => grps.add(g)));
        if (subs.size > 1) { c5 += subs.size - 1; d5.push(`${tName(t)} ${fmtSlot(s)} สอน ${subs.size} วิชาพร้อมกัน`); }
        if (grps.size > 1) { c6 += cell.length - 1; d6.push(`${tName(t)} ${fmtSlot(s)} สอน ${grps.size} กลุ่มพร้อมกัน`); }
      }
      add(5, 'ครูแต่ละคนห้ามสอนมากกว่า 1 วิชาในช่วงเวลาเดียวกัน', true, c5, d5);
      add(6, 'ครูแต่ละคนห้ามสอนมากกว่า 1 กลุ่มเรียนในช่วงเวลาเดียวกัน', true, c6, d6);
    }
    /* 7. ห้องไม่ซ้อน (วิชาเรียนรวมที่ใช้สถานที่เดียวกันพร้อมกัน นับเป็นกิจกรรมเดียว) */
    {
      let c = 0; const d = [];
      for (let r = 0; r < R; r++) for (let s = 0; s < S; s++) {
        const cell = rCells[r * S + s];
        if (cell.length <= 1) continue;
        const openVenue = !!rooms[r].open;
        let n = 0, joined = false;
        cell.forEach(ei => {
          const sub = subjects[entries[ei].subjectId];
          if (openVenue && sub && sub.combined) { if (!joined) { joined = true; n++; } }
          else n++;
        });
        if (n > 1) { c += n - 1; d.push(`${rooms[r].name} ${fmtSlot(s)} มี ${n} กิจกรรม`); }
      }
      add(7, 'ห้องเรียนแต่ละห้อง ห้ามมีการใช้งานมากกว่า 1 กิจกรรมในช่วงเวลาเดียวกัน (นับวิชาเรียนรวมที่สถานที่เดียวกันเป็นกิจกรรมเดียว)', true, c, d);
    }
    /* 8. ห้องเดิมตลอดช่วงที่เรียนติดต่อกัน */
    {
      let c = 0; const d = [];
      for (let g = 0; g < G; g++) for (let dd = 0; dd < D; dd++) {
        for (let p = 1; p < P; p++) {
          const a = gCells[g * S + dd * P + p - 1], b = gCells[g * S + dd * P + p];
          if (a.length !== 1 || b.length !== 1) continue;
          if (periods[p - 1].isLunch || periods[p].isLunch) continue;
          if (a[0].subjectId === b[0].subjectId && a[0].roomId !== b[0].roomId) {
            c++; d.push(`${gName(g)} วิชา ${sName(a[0].subjectId)} ${model.days[dd]} เปลี่ยนห้องกลางคาบ`);
          }
        }
      }
      add(8, 'ต้องใช้ห้องเรียนเดิมตลอดช่วงที่เรียนวิชาเดียวกันติดต่อกัน', true, c, d);
    }
    /* 9. คาบว่างคั่นเกิน 2 คาบ (นับพักเที่ยง) */
    {
      let c = 0; const d = [];
      for (let g = 0; g < G; g++) for (let dd = 0; dd < D; dd++) {
        let first = -1, last = -1;
        for (let p = 0; p < P; p++) if (gCells[g * S + dd * P + p].length) { if (first < 0) first = p; last = p; }
        if (first < 0) continue;
        let run = 0, runStart = -1;
        for (let p = first; p <= last; p++) {
          if (!gCells[g * S + dd * P + p].length) { if (!run) runStart = p; run++; }
          else {
            if (run > 2) { c++; d.push(`${gName(g)} ${model.days[dd]} ว่าง ${run} คาบติดกัน (${periods[runStart].start}-${periods[p - 1].end})`); }
            run = 0;
          }
        }
      }
      add(9, 'ถ้าเป็นไปได้ นักเรียนไม่ควรมีคาบว่างคั่นระหว่างวิชาเรียนในวันเดียวกันเกิน 2 คาบติดต่อกัน (นับพักเที่ยงด้วย)', false, c, d);
    }
    /* 10-12. วิชาที่กำหนดเวลา / เรียนรวม / ครูที่ปรึกษา */
    const fixedSubs = subjects.filter(s => s.fixedSlots && s.fixedSlots.length);
    const combSubs = subjects.filter(s => s.combined);
    const advSubs = subjects.filter(s => s.advisorOnly);
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        if (!r.fixedSlots || !r.fixedSlots.length) return;
        const want = new Set(r.fixedSlots), got = new Set(reqSlots[i]);
        let miss = 0;
        want.forEach(s => { if (!got.has(s)) miss++; });
        got.forEach(s => { if (!want.has(s)) miss++; });
        if (miss) { c += miss; d.push(`${gName(r.groupId)} วิชา ${sName(r.subjectId)} ไม่ตรงเวลาที่กำหนด ${miss} คาบ`); }
      });
      const label = fixedSubs.length
        ? groupBy(fixedSubs, s => s.fixedText).map(([t, names]) => `${names} ต้องเรียน ${t} น.`).join(' / ')
        : 'วิชาที่กำหนดวันเวลาเรียน ต้องเรียนตามวันเวลาที่กำหนด (ไม่มีรายวิชาประเภทนี้)';
      add(10, label, true, c, d);
    }
    {
      let c = 0; const d = [];
      combSubs.forEach(sub => {
        const rs = reqs.filter(r => r.subjectId === sub.id);
        if (rs.length < 2) return;
        const sig = (i) => reqRooms[i].map(x => x.s + ':' + x.roomId).sort().join(',');
        const base = sig(rs[0].id);
        rs.slice(1).forEach(r => {
          if (sig(r.id) !== base) { c++; d.push(`${gName(r.groupId)} ไม่ได้เรียน ${sName(sub.id)} พร้อมกัน/ห้องเดียวกันกับกลุ่มอื่น`); }
        });
        // ต้องเป็นสนาม/ห้องที่กำหนด
        rs.forEach(r => reqRooms[r.id].forEach(x => {
          if (!sub.rooms.includes(x.roomId)) { c++; d.push(`${gName(r.groupId)} เรียน ${sName(sub.id)} ผิดสถานที่`); }
        }));
      });
      const label = combSubs.length
        ? groupBy(combSubs, s => clean(s.roomText.replace(/\(.*?\)/g, ''))).map(([r, names]) => `${names} ต้องเรียนที่${r}พร้อมกันทุกห้อง`).join(' / ')
        : 'วิชาเรียนรวม ต้องเรียนพร้อมกันทุกห้อง (ไม่มีรายวิชาประเภทนี้)';
      add(11, label, true, c, d);
    }
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        const sub = subjects[r.subjectId];
        if (!sub.advisorOnly) return;
        const adv = groups[r.groupId].advisor;
        reqTeachers[i].forEach(t => {
          if (t !== adv) { c++; d.push(`${gName(r.groupId)} วิชา ${sub.name} สอนโดย ${tName(t)} ไม่ใช่ครูที่ปรึกษา`); }
        });
      });
      const label = advSubs.length
        ? `${joinNames(advSubs)} ครูผู้สอนต้องเป็นครูที่ปรึกษาของห้องนั้นเท่านั้น`
        : 'วิชาของครูที่ปรึกษา ครูผู้สอนต้องเป็นครูที่ปรึกษาของห้องนั้นเท่านั้น (ไม่มีรายวิชาประเภทนี้)';
      add(12, label, true, c, d);
    }
    /* 13. ไม่ควรเรียนเกินเวลาเลิก */
    {
      let c = 0; const d = [];
      for (let g = 0; g < G; g++) for (let s = 0; s < S; s++) {
        if (periods[s % P].late && gCells[g * S + s].length) { c++; d.push(`${gName(g)} เรียน ${fmtSlot(s)}`); }
      }
      add(13, `ถ้าเป็นไปได้ นักเรียนไม่ควรเรียนเกิน ${String(model.settings.softEnd).replace(':', '.')} น.`, false, c, d);
    }
    /* 14. พักเที่ยง */
    {
      let c = 0; const d = [];
      const lunch = periods.filter(p => p.isLunch);
      for (let g = 0; g < G; g++) for (let dd = 0; dd < D; dd++) lunch.forEach(p => {
        if (gCells[g * S + dd * P + p.index].length) { c++; d.push(`${gName(g)} มีเรียนช่วงพักเที่ยง ${model.days[dd]}`); }
      });
      for (let t = 0; t < T; t++) for (let dd = 0; dd < D; dd++) lunch.forEach(p => {
        if (tCells[t * S + dd * P + p.index].length) { c++; d.push(`${tName(t)} มีสอนช่วงพักเที่ยง ${model.days[dd]}`); }
      });
      if (!lunch.length) { c++; d.push('ไม่ได้กำหนดช่วงพักเที่ยง'); }
      add(14, `ต้องพักเที่ยงพร้อมกันเวลา ${String(model.settings.lunchStart).replace(':', '.')}-${String(model.settings.lunchEnd).replace(':', '.')} น. ของทุกวัน`, true, c, d);
    }
    /* 15. ไม่ฉีกคาบเรียน */
    {
      let c = 0; const d = [];
      reqs.forEach((r, i) => {
        const sl = Array.from(new Set(reqSlots[i])).sort((a, b) => a - b);
        if (!sl.length) return;
        let seg = 1;
        for (let k = 1; k < sl.length; k++) {
          const a = sl[k - 1], b = sl[k];
          const sameDay = Math.floor(a / P) === Math.floor(b / P);
          const contiguous = sameDay && b === a + 1 && periods[a % P].session === periods[b % P].session;
          if (!contiguous) seg++;
        }
        if (seg > 1) { c += seg - 1; d.push(`${gName(r.groupId)} วิชา ${sName(r.subjectId)} แยกเป็น ${seg} ช่วง`); }
      });
      add(15, 'ถ้าเป็นไปได้ ในรายวิชาเรียนแต่ละวิชา ไม่ควรฉีกคาบเรียนออกจากกัน (การเรียนก่อนและหลังพักเที่ยงให้นับเป็นคนละช่วงเรียน)', false, c, d);
    }
    /* 16. ครูไม่สะดวก */
    {
      let c = 0; const d = [];
      teachers.forEach((t, ti) => {
        t.unavail.forEach(s => {
          if (tCells[ti * S + s].length) { c++; d.push(`${t.name} สอน ${fmtSlot(s)} (ระบุไม่สะดวก)`); }
        });
      });
      add(16, 'ถ้าเป็นไปได้ ไม่ควรจัดครูสอนในช่วงที่ครูระบุว่าไม่สะดวก', false, c, d);
    }
    /* 17. ครูแผนกที่กำหนดต้องสอนทุกวัน */
    {
      let c = 0; const d = [];
      teachers.forEach((t, ti) => {
        if (!t.daily) return;
        for (let dd = 0; dd < D; dd++) {
          let any = false;
          for (let p = 0; p < P; p++) if (tCells[ti * S + dd * P + p].length) { any = true; break; }
          if (!any) { c++; d.push(`${t.name} ไม่มีสอนวัน${model.days[dd]}`); }
        }
      });
      const depts = (model.dailyDepts || []).join(', ') || '-';
      add(17, `ครูแผนก${depts} ทุกคนต้องมีชั่วโมงสอนทุกวัน`, true, c, d);
    }
    /* 18. คาบที่ 1 เริ่ม 08.00 */
    {
      let c = 0; const d = [];
      const first = periods[0];
      if (!first || first.start !== '08.00') { c = D; d.push(`คาบที่ 1 เริ่มเวลา ${first ? first.start : '-'}`); }
      add(18, 'คาบที่ 1 ต้องเริ่มเรียนเวลา 08.00 น. ทุกวันจันทร์ ถึงวันศุกร์', true, c, d);
    }
    /* 19. ประเภทห้องตรง */
    {
      let c = 0; const d = [];
      entries.forEach(e => {
        const sub = subjects[e.subjectId];
        if (!sub.rooms.includes(e.roomId)) {
          c++; d.push(`วิชา ${sub.name} ใช้ ${rooms[e.roomId] ? rooms[e.roomId].name : 'ไม่ระบุห้อง'} ไม่ตรงประเภท "${sub.roomText}"`);
        }
      });
      add(19, 'ต้องใช้ห้องปฏิบัติการให้ตรงตามประเภทที่ระบุในรายวิชา', true, c, d);
    }
    /* 20. มีเรียนคาบแรก */
    {
      let c = 0; const d = [];
      const fi = periods.findIndex(p => !p.isLunch);
      for (let g = 0; g < G; g++) for (let dd = 0; dd < D; dd++) {
        if (!gCells[g * S + dd * P + fi].length) { c++; d.push(`${gName(g)} วัน${model.days[dd]} ไม่มีเรียนคาบแรก`); }
      }
      add(20, 'ถ้าเป็นไปได้ให้แต่ละกลุ่มเรียนมีเรียนในคาบแรก เวลา 08.00 น. ทุกวันจันทร์ ถึงวันศุกร์', false, c, d);
    }
    /* 21. ห้องที่ใช้ไม่ได้ */
    {
      let c = 0; const d = [];
      rooms.forEach((r, ri) => r.unavail.forEach(s => {
        if (rCells[ri * S + s].length) { c++; d.push(`${r.name} ถูกใช้ ${fmtSlot(s)} (ช่วงที่ใช้ไม่ได้)`); }
      }));
      add(21, 'ห้ามใช้ห้องปฏิบัติการในช่วงที่ระบุว่าใช้ไม่ได้', true, c, d);
    }

    const hardCount = rows.filter(r => r.hard).reduce((a, r) => a + r.count, 0);
    const softCount = rows.filter(r => !r.hard).reduce((a, r) => a + r.count, 0);
    const violatedRules = rows.filter(r => r.violated).length;
    return { rows, hardCount, softCount, violatedRules, total: hardCount + softCount };
  }

  const api = { evaluate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTConstraints = api;
})(typeof self !== 'undefined' ? self : this);
