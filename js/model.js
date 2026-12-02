/* =========================================================================
 * model.js
 * แปลงข้อมูลดิบ (dataset ที่ผู้ใช้นำเข้า/แก้ไข) ให้เป็นโมเดลสำหรับตัวจัดตาราง
 * - แปลงช่วงเวลา, วัน, ครูที่สอนได้, ประเภทห้อง
 * - ตรวจสอบความถูกต้องของข้อมูลก่อนจัดตาราง
 * ใช้ได้ทั้งในเบราว์เซอร์ (window.TTModel) และ Node (module.exports)
 * ========================================================================= */
(function (root) {
  'use strict';

  const DAY_NAMES = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];

  const DEFAULT_SETTINGS = {
    term: '1/2569',
    days: 5,               // จันทร์-ศุกร์
    dayStart: '08:00',     // คาบที่ 1 เริ่ม
    dayEnd: '20:00',       // ช่วงเวลาที่แสดง/จัดได้
    periodMinutes: 60,
    lunchStart: '12:00',
    lunchEnd: '13:00',
    softEnd: '17:00',      // ไม่ควรเรียนเกินเวลานี้
    dailyDepartments: null, // แผนกที่ครูต้องมีสอนทุกวัน (null = อัตโนมัติ)
    timeLimit: 30          // วินาที
  };

  /* ---------------- ข้อความ ---------------- */
  function clean(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isBlank(v) {
    const s = clean(v);
    return s === '' || /^[-–—]+$/.test(s) || s === 'ไม่มี' || s.toLowerCase() === 'none' || s.toLowerCase() === 'null';
  }
  function normName(v) {
    return clean(v).replace(/^(ครู|อาจารย์|อ\.|นาย|นางสาว|นาง|น\.ส\.|mr\.?|mrs\.?|ms\.?)\s*/i, '').replace(/\s+/g, '').toLowerCase();
  }
  function normKey(v) {
    return clean(v).replace(/\s+/g, '').toLowerCase();
  }

  /* ---------------- เวลา ---------------- */
  function parseTime(v) {
    const s = clean(v);
    const m = s.match(/(\d{1,2})\s*[.:：]\s*(\d{2})/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const h = s.match(/^(\d{1,2})$/);
    if (h) return parseInt(h[1], 10) * 60;
    return null;
  }
  function fmtTime(min) {
    const h = Math.floor(min / 60), m = min % 60;
    return String(h).padStart(2, '0') + '.' + String(m).padStart(2, '0');
  }

  const DAY_RE = /(พฤหัสบดี|พฤหัส|อาทิตย์|จันทร์|อังคาร|พุธ|ศุกร์|เสาร์|ทุกวัน|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|พฤ\.|อา\.|จ\.|อ\.|พ\.|ศ\.|ส\.)/gi;
  function dayIndex(tok) {
    const t = tok.toLowerCase().replace('.', '');
    if (t === 'จันทร์' || t === 'จ' || t.startsWith('mon')) return 0;
    if (t === 'อังคาร' || t === 'อ' || t.startsWith('tue')) return 1;
    if (t === 'พุธ' || t === 'พ' || t.startsWith('wed')) return 2;
    if (t.startsWith('พฤ') || t.startsWith('thu')) return 3;
    if (t === 'ศุกร์' || t === 'ศ' || t.startsWith('fri')) return 4;
    if (t === 'เสาร์' || t === 'ส' || t.startsWith('sat')) return 5;
    if (t === 'อาทิตย์' || t === 'อา' || t.startsWith('sun')) return 6;
    return -1;
  }

  /**
   * แปลงข้อความช่วงเวลา เช่น "อังคาร 15.00-17.00 , ศุกร์ 13.00-17.00"
   * คืนค่า [{day, start, end}] (นาที) และ ok=false ถ้าแปลไม่ได้
   */
  function parseWindows(text, numDays) {
    const out = [];
    if (isBlank(text)) return { windows: out, ok: true };
    const nd = numDays || 7;
    const s = clean(text).replace(/น\./g, ' ').replace(/ถึง/g, '-').replace(/–|—/g, '-');
    // แยกตามวัน: หาตำแหน่งของชื่อวัน
    const parts = s.split(/[,;\n]|และ/).map(clean).filter(Boolean);
    let lastDays = null;
    let ok = true;
    for (const part of parts) {
      let days = [];
      const range = part.match(new RegExp(DAY_RE.source + '\\s*-\\s*' + DAY_RE.source, 'i'));
      if (range) {
        const a = dayIndex(range[1]), b = dayIndex(range[2]);
        if (a >= 0 && b >= 0) for (let d = a; d <= b; d++) days.push(d);
      } else {
        const found = part.match(DAY_RE) || [];
        for (const f of found) {
          if (f.toLowerCase() === 'ทุกวัน') { for (let d = 0; d < nd; d++) days.push(d); }
          else { const di = dayIndex(f); if (di >= 0) days.push(di); }
        }
      }
      if (!days.length && lastDays) days = lastDays;
      const times = [];
      const tre = /(\d{1,2})\s*[.:]\s*(\d{2})\s*-\s*(\d{1,2})\s*[.:]\s*(\d{2})/g;
      let m;
      while ((m = tre.exec(part)) !== null) {
        times.push([parseInt(m[1], 10) * 60 + parseInt(m[2], 10), parseInt(m[3], 10) * 60 + parseInt(m[4], 10)]);
      }
      if (!days.length) { ok = false; continue; }
      lastDays = days;
      if (!times.length) times.push([0, 24 * 60]); // ทั้งวัน
      for (const d of days) for (const t of times) out.push({ day: d, start: t[0], end: t[1] });
    }
    return { windows: out, ok };
  }

  /* ---------------- ตารางเวลา ---------------- */
  function buildPeriods(st) {
    const start = parseTime(st.dayStart) ?? 480;
    const end = parseTime(st.dayEnd) ?? 1200;
    const len = Math.max(15, parseInt(st.periodMinutes, 10) || 60);
    const ls = parseTime(st.lunchStart), le = parseTime(st.lunchEnd);
    const softEnd = parseTime(st.softEnd) ?? 1020;
    const periods = [];
    let session = 0, teachNo = 0, prevLunch = false;
    for (let t = start, i = 0; t + len <= end; t += len, i++) {
      const isLunch = ls !== null && le !== null && t < le && t + len > ls;
      if (!isLunch && prevLunch) session++;
      if (!isLunch) teachNo++;
      periods.push({
        index: i,
        startMin: t,
        endMin: t + len,
        start: fmtTime(t),
        end: fmtTime(t + len),
        isLunch,
        session: isLunch ? -1 : session,
        late: t >= softEnd,
        no: isLunch ? null : teachNo
      });
      prevLunch = isLunch;
    }
    return periods;
  }

  function windowsToSlots(windows, periods, D) {
    const P = periods.length;
    const set = new Set();
    for (const w of windows) {
      if (w.day >= D) continue;
      for (const p of periods) {
        if (p.startMin < w.end && p.endMin > w.start) set.add(w.day * P + p.index);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  /* ---------------- แผนก ---------------- */
  function deptOf(t) { return clean(t.department).replace(/^แผนก(วิชา)?/, '').trim(); }

  function defaultDailyDepartments(teachers) {
    const set = new Set();
    for (const t of teachers) {
      const d = deptOf(t);
      if (d && !/สามัญ|สัมพันธ์/.test(d)) set.add(d);
    }
    return Array.from(set);
  }

  /* ---------------- จับคู่ห้อง ---------------- */
  function roomMatches(spec, room) {
    const s = normKey(spec).replace(/\(.*?\)/g, '').replace(/เรียนรวม|รวม$/g, '');
    if (!s) return false;
    const type = normKey(room.type), name = normKey(room.name);
    if (s === type || s === name) return true;
    if (type && (type.includes(s) || s.includes(type))) return true;
    if (name && (name === s || name.startsWith(s))) return true;
    return false;
  }

  /* ---------------- จับคู่ครู ---------------- */
  function resolveTeacherSpec(spec, subjectName, teachers, groupAdvisorId) {
    // คืนค่า {ids:[], advisor:bool, unknown:[]}
    const raw = clean(spec);
    const res = { ids: [], advisor: false, unknown: [], any: false };
    if (isBlank(raw)) {
      // ใช้ข้อมูล "วิชาที่สอน" ของครู
      const sn = normKey(subjectName);
      teachers.forEach((t, i) => {
        const subs = clean(t.subjects).split(/[,;\/|]|และ/).map(normKey).filter(Boolean);
        if (subs.some(x => x === sn || sn.includes(x) || x.includes(sn))) res.ids.push(i);
      });
      return res;
    }
    if (/ที่ปรึกษา/.test(raw)) {
      res.advisor = true;
      if (groupAdvisorId !== null && groupAdvisorId !== undefined) res.ids.push(groupAdvisorId);
      return res;
    }
    if (/คนใดก็ได้|ใครก็ได้|ทุกคน|คนไหนก็ได้|any/i.test(raw)) {
      res.any = true;
      const m = raw.match(/แผนก(?:วิชา)?\s*([^\s]+?)(?:คนใดก็ได้|ใครก็ได้|ทุกคน|คนไหนก็ได้|$|\s)/);
      const dept = m ? normKey(m[1]) : '';
      teachers.forEach((t, i) => {
        const d = normKey(deptOf(t));
        if (!dept || (d && (d.includes(dept) || dept.includes(d)))) res.ids.push(i);
      });
      return res;
    }
    const names = raw.split(/\s+หรือ\s+|หรือ|,|\/|;|\||\s+และ\s+|\bor\b/i).map(clean).filter(Boolean);
    for (const n of names) {
      const k = normName(n);
      let idx = teachers.findIndex(t => normName(t.name) === k);
      if (idx < 0) idx = teachers.findIndex(t => { const tn = normName(t.name); return tn && (tn.includes(k) || k.includes(tn)); });
      if (idx >= 0) { if (!res.ids.includes(idx)) res.ids.push(idx); }
      else res.unknown.push(n);
    }
    return res;
  }

  /* ---------------- กลุ่มเรียนที่ใช้รายวิชา ---------------- */
  function resolveSubjectGroups(spec, groups) {
    if (isBlank(spec) || /ทุกกลุ่ม|ทุกห้อง|ทั้งหมด|all/i.test(clean(spec))) return groups.map((_, i) => i);
    const toks = clean(spec).split(/[,;|]|\s+และ\s+/).map(normKey).filter(Boolean);
    const ids = [];
    groups.forEach((g, i) => {
      const n = normKey(g.name), lv = normKey(g.level), dp = normKey(g.department);
      const prefixOk = (t) => n.startsWith(t) && !(/\d/.test(t[t.length - 1]) && /\d/.test(n[t.length] || ''));
      if (toks.some(t => n === t || prefixOk(t) || (lv && lv === t) || (dp && dp === t))) ids.push(i);
    });
    return ids;
  }

  function toInt(v) {
    const m = clean(v).match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }
  function truthy(v) {
    const s = clean(v).toLowerCase();
    return s === 'true' || s === 'ใช่' || s === 'y' || s === 'yes' || s === '1' || s === 'รวม' || s === 'เรียนรวม';
  }

  function sizeLabel(ds) {
    const g = (ds.groups || []).length, t = (ds.teachers || []).length, s = (ds.subjects || []).length;
    if (g <= 3 && t <= 8 && s <= 15) return 'เล็ก';
    if (g <= 10 && t <= 25 && s <= 40) return 'กลาง';
    return 'ใหญ่';
  }

  /**
   * compile(dataset) -> { model, errors[], warnings[] }
   */
  function compile(dataset) {
    const errors = [], warnings = [];
    const st = Object.assign({}, DEFAULT_SETTINGS, dataset.settings || {});
    const D = Math.min(7, Math.max(1, parseInt(st.days, 10) || 5));
    const periods = buildPeriods(st);
    const P = periods.length;
    if (!P) errors.push('ช่วงเวลาเรียนไม่ถูกต้อง (ตรวจสอบเวลาเริ่ม/สิ้นสุด และความยาวคาบ)');

    const rawTeachers = (dataset.teachers || []).filter(t => !isBlank(t.name));
    const rawGroups = (dataset.groups || []).filter(g => !isBlank(g.name));
    const rawRooms = (dataset.rooms || []).filter(r => !isBlank(r.name));
    const rawSubjects = (dataset.subjects || []).filter(s => !isBlank(s.name));

    if (!rawTeachers.length) errors.push('ยังไม่มีข้อมูลครูผู้สอน');
    if (!rawGroups.length) errors.push('ยังไม่มีข้อมูลกลุ่มเรียน');
    if (!rawRooms.length) errors.push('ยังไม่มีข้อมูลห้องเรียน');
    if (!rawSubjects.length) errors.push('ยังไม่มีข้อมูลรายวิชา');

    let dailyDepts = Array.isArray(st.dailyDepartments) ? st.dailyDepartments.map(clean).filter(Boolean) : null;
    if (!dailyDepts) dailyDepts = defaultDailyDepartments(rawTeachers);

    const teachers = rawTeachers.map((t, i) => {
      const w = parseWindows(t.unavailable, D);
      if (!w.ok) warnings.push(`อ่านเวลาไม่สะดวกของ ${clean(t.name)} ไม่ได้บางส่วน: "${clean(t.unavailable)}"`);
      const dept = deptOf(t);
      return {
        id: i, name: clean(t.name), dept,
        subjectsText: clean(t.subjects),
        unavailText: isBlank(t.unavailable) ? '' : clean(t.unavailable),
        unavail: windowsToSlots(w.windows, periods, D),
        daily: !!dept && dailyDepts.some(d => normKey(d) === normKey(dept) || normKey(dept).includes(normKey(d)))
      };
    });

    const groups = rawGroups.map((g, i) => {
      let adv = null;
      if (!isBlank(g.advisor)) {
        const r = resolveTeacherSpec(g.advisor, '', teachers.map(t => ({ name: t.name, department: t.dept })), null);
        if (r.ids.length) adv = r.ids[0];
        else warnings.push(`ไม่พบครูที่ปรึกษา "${clean(g.advisor)}" ของกลุ่ม ${clean(g.name)} ในรายชื่อครู`);
      }
      return { id: i, name: clean(g.name), advisor: adv, level: clean(g.level), department: clean(g.department) };
    });

    const rooms = rawRooms.map((r, i) => {
      const w = parseWindows(r.unavailable, D);
      if (!w.ok) warnings.push(`อ่านช่วงที่ใช้ไม่ได้ของ ${clean(r.name)} ไม่ได้บางส่วน: "${clean(r.unavailable)}"`);
      return {
        id: i, name: clean(r.name), type: clean(r.type),
        unavailText: isBlank(r.unavailable) ? '' : clean(r.unavailable),
        unavail: windowsToSlots(w.windows, periods, D)
      };
    });

    const teacherLike = rawTeachers.map(t => ({ name: t.name, department: t.department, subjects: t.subjects }));

    const subjects = [];
    const reqs = [];
    rawSubjects.forEach((s, si) => {
      const name = clean(s.name);
      const periodsN = toInt(s.periods);
      const roomSpec = clean(s.roomType);
      const combined = truthy(s.combined) || /เรียนรวม|รวมกัน|พร้อมกันทุก/.test(roomSpec);
      const roomIds = rooms.filter(r => roomMatches(roomSpec, r)).map(r => r.id);
      if (!roomIds.length) errors.push(`รายวิชา "${name}" ต้องใช้ห้องประเภท "${roomSpec || '-'}" แต่ไม่พบห้องประเภทนี้`);
      let fixedSlots = null;
      if (!isBlank(s.fixedTime)) {
        const w = parseWindows(s.fixedTime, D);
        const slots = windowsToSlots(w.windows, periods, D).filter(x => !periods[x % P].isLunch);
        if (!w.ok || !slots.length) warnings.push(`อ่านเวลาเรียนที่กำหนดของ "${name}" ไม่ได้: "${clean(s.fixedTime)}"`);
        else {
          fixedSlots = slots;
          if (periodsN && slots.length !== periodsN) warnings.push(`"${name}" กำหนดเวลาเรียน ${slots.length} คาบ แต่จำนวนคาบระบุ ${periodsN} คาบ (ใช้ตามเวลาที่กำหนด)`);
        }
      }
      const n = fixedSlots ? fixedSlots.length : periodsN;
      if (!n) { errors.push(`รายวิชา "${name}" ไม่ได้ระบุจำนวนคาบ`); }
      const groupIds = resolveSubjectGroups(s.groups, groups);
      if (!groupIds.length) warnings.push(`รายวิชา "${name}" ไม่ตรงกับกลุ่มเรียนใด (คอลัมน์กลุ่มเรียน: "${clean(s.groups)}")`);
      const advisorOnly = /ที่ปรึกษา/.test(clean(s.teachers));
      const subj = {
        id: subjects.length, name, code: clean(s.code), periods: n,
        teacherText: clean(s.teachers), roomText: roomSpec, rooms: roomIds,
        fixedText: isBlank(s.fixedTime) ? '' : clean(s.fixedTime),
        fixedSlots, combined, advisorOnly, groupIds
      };
      subjects.push(subj);
      const unknownReported = new Set();
      for (const gi of groupIds) {
        const r = resolveTeacherSpec(s.teachers, name, teacherLike, groups[gi].advisor);
        r.unknown.forEach(u => { if (!unknownReported.has(u)) { unknownReported.add(u); errors.push(`รายวิชา "${name}" ระบุครู "${u}" ซึ่งไม่มีในรายชื่อครู`); } });
        if (!r.ids.length && !r.unknown.length) {
          if (r.advisor) errors.push(`กลุ่ม ${groups[gi].name} ไม่มีครูที่ปรึกษา จึงจัดวิชา "${name}" ไม่ได้`);
          else errors.push(`ไม่พบครูที่สอนวิชา "${name}" ได้`);
        }
        reqs.push({
          id: reqs.length, subjectId: subj.id, groupId: gi, periods: n,
          teachers: r.ids, rooms: roomIds, fixedSlots, combined
        });
      }
    });

    // ตรวจภาระ: คาบต่อกลุ่ม
    const teachSlotsPerDay = periods.filter(p => !p.isLunch).length;
    groups.forEach(g => {
      let total = 0;
      const seen = new Set();
      reqs.filter(r => r.groupId === g.id).forEach(r => { total += r.periods; seen.add(r.subjectId); });
      if (total > teachSlotsPerDay * D) errors.push(`กลุ่ม ${g.name} มีคาบเรียน ${total} คาบ เกินจำนวนคาบที่จัดได้ (${teachSlotsPerDay * D})`);
      g.totalPeriods = total;
    });
    // ภาระครูที่ระบุแน่นอน
    const fixedLoad = new Array(teachers.length).fill(0);
    reqs.forEach(r => { if (r.teachers.length === 1) fixedLoad[r.teachers[0]] += r.periods; });
    // หักวิชาเรียนรวม (นับครั้งเดียว) ไม่จำเป็นต่อการตรวจเบื้องต้น
    teachers.forEach((t, i) => {
      if (fixedLoad[i] > teachSlotsPerDay * D) errors.push(`ครู ${t.name} มีภาระสอน ${fixedLoad[i]} คาบ เกินจำนวนคาบที่จัดได้`);
    });

    const model = {
      version: 1,
      settings: st,
      days: DAY_NAMES.slice(0, D),
      D, P, periods,
      teachers, groups, rooms, subjects, reqs,
      dailyDepts
    };
    return { model, errors, warnings };
  }

  const api = {
    DAY_NAMES, DEFAULT_SETTINGS, clean, isBlank, normName, normKey,
    parseTime, fmtTime, parseWindows, buildPeriods, windowsToSlots,
    resolveTeacherSpec, roomMatches, compile, sizeLabel, defaultDailyDepartments, deptOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTModel = api;
})(typeof self !== 'undefined' ? self : this);
