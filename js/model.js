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
    scoutTime: 'พุธ 15.00-17.00', // เวลาเรียนลูกเสือ ใช้เมื่อไฟล์นำเข้าไม่ได้ระบุ (เว้นว่าง = ไม่ล็อกเวลา)
    scoutLevels: '',  // ระดับชั้นที่ล็อกเวลาลูกเสือ (เว้นว่าง = ทุกระดับชั้น)
    timeLimit: 30          // วินาที
  };

  /* วิชากิจกรรมที่ต้องเรียนรวมทุกห้องตามเวลาที่กำหนด */
  const SCOUT_RE = /ลูกเสือ|เนตรนารี|ยุวกาชาด|ผู้บำเพ็ญ|ลกเสอ|เนตรนาร|ยวกาชาด/;
  /* สถานที่โล่งที่รองรับหลายกลุ่มพร้อมกันได้ (นับเป็นกิจกรรมเดียว) */
  const OPEN_VENUE_RE = /สนาม|ลาน|หอประชุม|โรงยิม|โรงพลศึกษา|อเนกประสงค์|เอนกประสงค์|field|ground|gym|hall|auditorium/i;

  /* ---------------- ข้อความ ---------------- */
  function clean(v) {
    if (v === null || v === undefined) return '';
    let s = String(v).replace(/ /g, ' ');
    try { s = s.normalize('NFC'); } catch (e) { /* เบราว์เซอร์เก่า */ }
    return s.replace(/\s+/g, ' ').trim();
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
  /* บาง PDF วางสระ/วรรณยุกต์ไทยสลับที่ (เช่น "สามัญ" -> "สามญั")
     จึงเทียบข้อความสำรองอีกชั้นโดยตัดเครื่องหมายเหล่านี้ออก */
  function fold(v) {
    return normKey(v).replace(/[ัิ-ฺ็-๎]/g, '');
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
    const skip = ['สามัญ', 'สัมพันธ์', 'พื้นฐาน'].map(fold);
    for (const t of teachers) {
      const d = deptOf(t);
      if (d && !skip.some(x => fold(d).includes(x))) set.add(d);
    }
    return Array.from(set);
  }

  /* ---------------- จับคู่ห้อง ---------------- */
  function roomMatches(spec, room) {
    const base = clean(spec).replace(/\(.*?\)/g, '').replace(/เรียนรวม|รวม$/g, '');
    if (!clean(base)) return false;
    const pairs = [[normKey(base), normKey(room.type), normKey(room.name)], [fold(base), fold(room.type), fold(room.name)]];
    for (const [s, type, name] of pairs) {
      if (!s) continue;
      if (s === type || s === name) return true;
      if (type && (type.includes(s) || s.includes(type))) return true;
      if (name && (name === s || name.startsWith(s))) return true;
    }
    return false;
  }

  /* ---------------- จับคู่ครู ---------------- */

  /** เทียบชื่อแบบปลอดภัยกับเลขท้ายชื่อ: "คอม1" ต้องไม่ไปตรงกับ "คอม10" */
  function nameHit(long, short) {
    if (!short || short.length < 2 || !long.includes(short)) return false;
    let from = 0, i;
    while ((i = long.indexOf(short, from)) >= 0) {
      const before = long[i - 1] || '', after = long[i + short.length] || '';
      const headDigit = /\d/.test(short[0]), tailDigit = /\d/.test(short[short.length - 1]);
      if (!(tailDigit && /\d/.test(after)) && !(headDigit && /\d/.test(before))) return true;
      from = i + 1;
    }
    return false;
  }

  function findTeacher(name, teachers) {
    const k = normName(name);
    if (!k) return -1;
    let idx = teachers.findIndex(t => normName(t.name) === k);
    if (idx >= 0) return idx;
    const kf = fold(k);
    idx = teachers.findIndex(t => fold(normName(t.name)) === kf);
    if (idx >= 0) return idx;
    idx = teachers.findIndex(t => {
      const tn = normName(t.name);
      return tn && (nameHit(tn, k) || nameHit(k, tn));
    });
    if (idx >= 0) return idx;
    return teachers.findIndex(t => {
      const tn = fold(normName(t.name));
      return tn && (nameHit(tn, kf) || nameHit(kf, tn));
    });
  }

  /** ขยายช่วงชื่อครู เช่น "ครูคอม1-3" หรือ "ครูคอม1-ครูคอม3" */
  function expandRange(token) {
    const s = clean(token);
    const build = (prefix, a, b) => {
      if (!prefix || b < a || b - a > 80) return null;
      const out = [];
      for (let i = a; i <= b; i++) out.push(prefix + i);
      return out;
    };
    let m = s.match(/^(.*?\D)(\d+)\s*[-–—ถึง]+\s*(\d+)$/);
    if (m) return build(m[1], +m[2], +m[3]);
    m = s.match(/^(.*?\D)(\d+)\s*[-–—ถึง]+\s*(.*?\D)(\d+)$/);
    if (m && normKey(m[1]) === normKey(m[3])) return build(m[1], +m[2], +m[4]);
    return null;
  }

  const ANY_WORD = /คนใดก็ได้|ใครก็ได้|คนไหนก็ได้|ท่านใดก็ได้|ทุกคน|คนใดคนหนึ่ง|\bany\b/i;

  /**
   * แปลงข้อความ "ครูที่สอนได้" เป็นรายชื่อครู
   * รองรับ: ชื่อเดี่ยว / "ก หรือ ข" / "ครูคอม1-3 คนใดก็ได้" / "ครูแผนกคอมพิวเตอร์คนใดก็ได้" / "ครูที่ปรึกษา"
   * คืนค่า { ids, advisor, unknown, any, deptMiss }
   */
  function resolveTeacherSpec(spec, subjectName, teachers, groupAdvisorId) {
    const raw = clean(spec);
    const res = { ids: [], advisor: false, unknown: [], any: false, deptMiss: '' };
    const push = (i) => { if (i >= 0 && res.ids.indexOf(i) < 0) res.ids.push(i); };

    if (isBlank(raw)) {
      // ไม่ได้ระบุครู: ใช้คอลัมน์ "วิชาที่สอน" ของครูแทน
      const sn = normKey(subjectName);
      teachers.forEach((t, i) => {
        const subs = clean(t.subjects).split(/[,;\/|]|และ/).map(normKey).filter(Boolean);
        if (subs.some(x => x === sn || (x.length >= 3 && sn.includes(x)) || (sn.length >= 3 && x.includes(sn)))) push(i);
      });
      return res;
    }
    if (/ที่ปรึกษา/.test(raw)) {
      res.advisor = true;
      if (groupAdvisorId !== null && groupAdvisorId !== undefined) push(groupAdvisorId);
      return res;
    }

    const isAny = ANY_WORD.test(raw);
    if (isAny) res.any = true;
    const body = clean(raw.replace(new RegExp(ANY_WORD.source, 'gi'), ' '));

    // รูปแบบแผนก เช่น "ครูแผนกวิชาคอมพิวเตอร์"
    const dm = body.match(/^(?:ครู)?\s*แผนก(?:วิชา)?\s*(.+)$/);
    if (dm) {
      const dept = normKey(dm[1]), deptF = fold(dm[1]);
      teachers.forEach((t, i) => {
        const d = normKey(deptOf(t)), df = fold(deptOf(t));
        if ((d && (d.includes(dept) || dept.includes(d))) || (df && deptF && (df.includes(deptF) || deptF.includes(df)))) push(i);
      });
      if (res.ids.length) return res;
      res.deptMiss = clean(dm[1]);
      teachers.forEach((t, i) => push(i));   // ไม่พบแผนกนี้: อนุญาตครูคนใดก็ได้ แล้วเตือนผู้ใช้
      return res;
    }

    // รายชื่อครู (รองรับช่วงตัวเลข)
    const tokens = body.split(/\s+หรือ\s+|หรือ|,|;|\||\s+และ\s+|\bor\b/i).map(clean).filter(Boolean);
    tokens.forEach(tok => {
      const names = expandRange(tok) || [tok];
      let hit = false;
      names.forEach(n => { const i = findTeacher(n, teachers); if (i >= 0) { hit = true; push(i); } });
      if (!hit) {
        // เผื่อเขียนคั่นด้วย / เช่น "ครูก/ครูข"
        const alt = tok.split('/').map(clean).filter(Boolean);
        if (alt.length > 1) alt.forEach(n => { const i = findTeacher(n, teachers); if (i >= 0) { hit = true; push(i); } });
      }
      if (!hit) res.unknown.push(tok);
    });
    if (!res.ids.length && isAny && !res.unknown.length) teachers.forEach((t, i) => push(i));
    return res;
  }

  /* ---------------- กลุ่มเรียนที่ใช้รายวิชา ---------------- */

  /** ระดับชั้นของกลุ่ม: "ปวช.1/2" -> "ปวช.1" */
  function levelOfGroup(g) {
    const n = clean(g.name);
    const i = n.indexOf('/');
    return i > 0 ? clean(n.slice(0, i)) : clean(g.level || '');
  }

  /** ค้นข้อความแบบระวังเลขติดกัน: "ปวช.1" ต้องไม่ไปตรงกับ "ปวช.11" หรือ "ปวช.1/2" */
  function tokenIn(hay, needle) {
    if (!needle || needle.length < 2) return false;
    if (!hay.includes(needle)) {
      const hf = fold(hay), nf = fold(needle);
      return hf !== hay || nf !== needle ? tokenIn(hf, nf) : false;
    }
    let from = 0, i;
    while ((i = hay.indexOf(needle, from)) >= 0) {
      const before = hay[i - 1] || '', after = hay[i + needle.length] || '';
      const tailDigit = /\d/.test(needle[needle.length - 1]);
      const okAfter = !(tailDigit && /[\d/]/.test(after));
      const okBefore = !/\d/.test(before);
      if (okAfter && okBefore) return true;
      from = i + 1;
    }
    return false;
  }

  /**
   * หากลุ่มเรียนของรายวิชา
   * 1) ใช้คอลัมน์ "กลุ่มเรียน" ถ้ามี
   * 2) ถ้าไม่มี ให้ดูจากชื่อวิชา เช่น "การเขียนโปรแกรม ปวช.1" -> ทุกกลุ่มระดับ ปวช.1
   * 3) ถ้ายังไม่พบ ถือว่าใช้กับทุกกลุ่ม
   */
  function resolveSubjectGroups(spec, groups, subjectName) {
    const all = groups.map((_, i) => i);
    const s = clean(spec);
    if (!isBlank(s) && !/ทุกกลุ่ม|ทุกห้อง|ทั้งหมด|all/i.test(s)) {
      const toks = s.split(/[,;|]|\s+และ\s+/).map(normKey).filter(Boolean);
      const ids = [];
      groups.forEach((g, i) => {
        const n = normKey(g.name), lv = normKey(levelOfGroup(g)), dp = normKey(g.department);
        const prefixOk = (t) => n.startsWith(t) && !(/\d/.test(t[t.length - 1]) && /[\d]/.test(n[t.length] || ''));
        if (toks.some(t => n === t || prefixOk(t) || (lv && lv === t) || (dp && dp === t))) ids.push(i);
      });
      if (ids.length) return ids;
    }
    const sn = normKey(subjectName);
    if (sn) {
      // ชื่อกลุ่มเต็มอยู่ในชื่อวิชา เช่น "โฮมรูม ปวช.1/1"
      const byName = [];
      groups.forEach((g, i) => { if (tokenIn(sn, normKey(g.name))) byName.push(i); });
      if (byName.length) return byName;
      // ระดับชั้นอยู่ในชื่อวิชา เช่น "การเขียนโปรแกรม ปวช.1"
      const levels = {};
      groups.forEach((g, i) => {
        const lv = normKey(levelOfGroup(g));
        if (lv) (levels[lv] = levels[lv] || []).push(i);
      });
      let best = null;
      Object.keys(levels).forEach(lv => {
        if (tokenIn(sn, lv) && (!best || lv.length > best.lv.length)) best = { lv, ids: levels[lv] };
      });
      if (best && best.ids.length < groups.length) return best.ids;
    }
    return all;
  }

  /** กลุ่มเหล่านี้อยู่ในระดับชั้นที่ระบุหรือไม่ (เว้นว่าง = ทุกระดับชั้น) */
  function levelsMatch(groupIds, groups, spec) {
    const toks = clean(spec).split(/[,;|]|\s+และ\s+/).map(normKey).filter(Boolean);
    if (!toks.length) return true;
    return groupIds.some(gi => {
      const g = groups[gi];
      if (!g) return false;
      const lv = normKey(levelOfGroup(g)), nm = normKey(g.name);
      return toks.some(t => lv === t || nm === t || (lv && tokenIn(lv, t)) || (nm && tokenIn(nm, t)));
    });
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
    if (g <= 3 && t <= 8 && s <= 16) return 'เล็ก';
    if (g <= 6 && t <= 12 && s <= 28) return 'กลาง';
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
        daily: !!dept && dailyDepts.some(d => normKey(d) === normKey(dept) || normKey(dept).includes(normKey(d)) || (fold(d) && fold(dept).includes(fold(d))))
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
      const label = clean(r.name) + ' ' + clean(r.type);
      return {
        id: i, name: clean(r.name), type: clean(r.type),
        unavailText: isBlank(r.unavailable) ? '' : clean(r.unavailable),
        unavail: windowsToSlots(w.windows, periods, D),
        open: OPEN_VENUE_RE.test(label) || OPEN_VENUE_RE.test(fold(label))
      };
    });

    const teacherLike = rawTeachers.map(t => ({ name: t.name, department: t.department, subjects: t.subjects }));

    const subjects = [];
    const reqs = [];
    rawSubjects.forEach((s, si) => {
      const name = clean(s.name);
      const periodsN = toInt(s.periods);
      const roomSpec = clean(s.roomType);
      const isScout = SCOUT_RE.test(name) || SCOUT_RE.test(fold(name));
      // วิชาลูกเสือต้องเรียนรวมทุกห้อง และเรียนตามเวลาที่กำหนด ถ้าไฟล์ไม่ได้ระบุให้ใช้ค่าตั้งต้น
      const combined = truthy(s.combined) || /เรียนรวม|รวมกัน|พร้อมกันทุก/.test(roomSpec) || isScout;
      const groupIds = resolveSubjectGroups(s.groups, groups, name);
      if (isScout && isBlank(s.fixedTime) && !isBlank(st.scoutTime) && levelsMatch(groupIds, groups, st.scoutLevels)) {
        s = Object.assign({}, s, { fixedTime: st.scoutTime });
      }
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
        if (r.deptMiss && !unknownReported.has('dept:' + r.deptMiss)) {
          unknownReported.add('dept:' + r.deptMiss);
          warnings.push(`รายวิชา "${name}" ระบุครูแผนก "${r.deptMiss}" แต่ไม่พบครูในแผนกนี้ ระบบจะให้ครูคนใดก็ได้สอนแทน`);
        }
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

    /* ---------- ตรวจความถูกต้องเพิ่มเติม พร้อมคำแนะนำ ---------- */
    // 1) ชื่อซ้ำ (เทียบแบบไม่สนช่องว่าง/ตัวพิมพ์)
    const dupCheck = (list, label, hint) => {
      const seen = new Map();
      list.forEach(x => {
        const k = normKey(x.name);
        if (!k) return;
        seen.set(k, (seen.get(k) || 0) + 1);
      });
      seen.forEach((n, k) => {
        if (n > 1) {
          const nm = list.find(x => normKey(x.name) === k).name;
          errors.push(`${label} "${nm}" ซ้ำกัน ${n} รายการ แนะนำ: ${hint}`);
        }
      });
    };
    dupCheck(teachers, 'ชื่อครู', 'ลบแถวที่ซ้ำ หรือเติมตัวเลขต่อท้ายให้ไม่ซ้ำ');
    // ชื่อครูที่คล้ายกันมาก (ต่างแค่คำว่า ครู/อาจารย์ ช่องว่าง หรือวรรณยุกต์) อาจเป็นคนเดียวกันที่พิมพ์ต่างกัน
    {
      const simKey = (n) => fold(String(n).replace(/^(ครู|อาจารย์|อ\.|นาย|นางสาว|นาง)\s*/, ''));
      const seen = new Map();
      teachers.forEach(t => {
        const k = simKey(t.name);
        if (!k) return;
        const prev = seen.get(k);
        if (prev && normKey(prev) !== normKey(t.name)) warnings.push(`ชื่อครู "${prev}" กับ "${t.name}" คล้ายกันมาก อาจเป็นคนเดียวกัน แนะนำ: ถ้าเป็นคนเดียวกันให้แก้ชื่อให้ตรงกันแล้วลบแถวที่ซ้ำ`);
        else if (!prev) seen.set(k, t.name);
      });
    }
    dupCheck(groups, 'กลุ่มเรียน', 'ลบแถวที่ซ้ำ หรือแก้ชื่อกลุ่มให้ไม่ซ้ำ เช่น ปวช.1/1 และ ปวช.1/2');
    dupCheck(rooms, 'ชื่อห้อง', 'ลบแถวที่ซ้ำ หรือแก้ชื่อห้องให้ไม่ซ้ำ');
    {
      const seenSub = new Map();
      subjects.forEach(sb => {
        const k = normKey(sb.name) + '|' + sb.groupIds.join(',') + '|' + normKey(sb.teacherText);
        if (seenSub.has(k)) warnings.push(`รายวิชา "${sb.name}" ซ้ำกันสำหรับกลุ่มเดียวกัน ระบบจะจัดให้ทั้งสองรายการ แนะนำ: ถ้าไม่ได้ตั้งใจ ให้ลบแถวที่ซ้ำ`);
        else seenSub.set(k, true);
      });
    }
    // 2) ช่องว่างที่สำคัญ
    rooms.forEach(r => { if (!r.type) warnings.push(`ห้อง "${r.name}" ไม่ได้ระบุประเภท แนะนำ: ใส่ประเภท เช่น ห้องทฤษฎี หรือ ห้องคอมพิวเตอร์ เพื่อให้ระบบจับคู่กับรายวิชาได้`); });
    groups.forEach(g => { if (isBlank(rawGroups[g.id].advisor) && subjects.some(sb => sb.advisorOnly && sb.groupIds.includes(g.id))) warnings.push(`กลุ่ม ${g.name} ไม่มีครูที่ปรึกษา แนะนำ: ใส่ชื่อครูที่ปรึกษาในข้อมูลกลุ่มเรียน (จำเป็นสำหรับวิชาลูกเสือ/โฮมรูม)`); });
    // 3) เวลาซ้อน: วิชาที่กำหนดเวลาไว้ของกลุ่มเดียวกันทับกัน (รวมเป็นข้อความเดียวต่อคู่วิชา)
    {
      const clash = new Map();
      groups.forEach(g => {
        const used = new Map();
        subjects.forEach(sb => {
          if (!sb.fixedSlots || !sb.groupIds.includes(g.id)) return;
          sb.fixedSlots.forEach(x => {
            const prev = used.get(x);
            if (prev && prev !== sb.name) {
              const k = prev + '|' + sb.name;
              const o = clash.get(k) || { a: prev, b: sb.name, groups: new Set(), slots: new Set() };
              o.groups.add(g.name); o.slots.add(x); clash.set(k, o);
            } else used.set(x, sb.name);
          });
        });
      });
      clash.forEach(o => {
        const sl = Array.from(o.slots).sort((x, y) => x - y);
        const d = Math.floor(sl[0] / P), first = periods[sl[0] % P], last = periods[sl[sl.length - 1] % P];
        errors.push(`เวลาซ้อน: "${o.a}" และ "${o.b}" กำหนดเวลาเดียวกัน (${DAY_NAMES[d]} ${first.start}-${last.end}) ในกลุ่ม ${Array.from(o.groups).join(', ')} แนะนำ: เปลี่ยนเวลาเรียนที่กำหนดของวิชาใดวิชาหนึ่ง`);
      });
    }
    // 3b) ครูชนกัน: ครูคนเดียวต้องสอนวิชาที่กำหนดเวลาไว้ ทับกันคนละวิชา/คนละกลุ่ม
    {
      const tUse = new Map();
      const tClash = new Map();
      reqs.forEach(r => {
        if (!r.fixedSlots || r.teachers.length !== 1) return;
        const t = r.teachers[0];
        r.fixedSlots.forEach(x => {
          const key = t + ':' + x;
          const prev = tUse.get(key);
          const me = r.combined ? 'c' + r.subjectId : 'r' + r.id;
          if (prev && prev.me !== me) {
            const k = t + '|' + prev.sid + '|' + r.subjectId;
            const o = tClash.get(k) || { t, a: subjects[prev.sid].name, b: subjects[r.subjectId].name, slots: new Set() };
            o.slots.add(x); tClash.set(k, o);
          } else if (!prev) tUse.set(key, { me, sid: r.subjectId });
        });
      });
      tClash.forEach(o => {
        const sl = Array.from(o.slots).sort((x, y) => x - y);
        const d = Math.floor(sl[0] / P);
        errors.push(`ครูชนกัน: ${teachers[o.t].name} ต้องสอน "${o.a}" และ "${o.b}" ในเวลาเดียวกัน (${DAY_NAMES[d]} ${periods[sl[0] % P].start}-${periods[sl[sl.length - 1] % P].end}) แนะนำ: เปลี่ยนเวลาที่กำหนด หรือเพิ่มครูที่สอนแทนได้`);
      });
      // ครูไม่สะดวกตรงกับเวลาที่วิชาถูกล็อกไว้
      const warned = new Set();
      reqs.forEach(r => {
        if (!r.fixedSlots || r.teachers.length !== 1) return;
        const t = teachers[r.teachers[0]];
        const un = new Set(t.unavail);
        if (r.fixedSlots.some(x => un.has(x)) && !warned.has(t.id + '|' + r.subjectId)) {
          warned.add(t.id + '|' + r.subjectId);
          warnings.push(`${t.name} แจ้งไม่สะดวกในเวลาที่วิชา "${subjects[r.subjectId].name}" ถูกกำหนดไว้ แนะนำ: ตรวจเวลาไม่สะดวกของครู หรือเปลี่ยนเวลาเรียน`);
        }
      });
    }
    // 4) ห้องไม่พอ: ความต้องการคาบของแต่ละประเภทห้อง เทียบกับคาบว่างของห้องประเภทนั้น
    {
      const teachIdx = periods.filter(p => !p.isLunch).map(p => p.index);
      const softIdx = periods.filter(p => !p.isLunch && !p.late).map(p => p.index);
      const supply = (roomIds, idxs) => roomIds.reduce((a, ri) => {
        const un = new Set(rooms[ri].unavail);
        let c = 0;
        for (let d = 0; d < D; d++) idxs.forEach(pi => { if (!un.has(d * P + pi)) c++; });
        return a + c;
      }, 0);
      const bySet = new Map();
      const countedCombined = new Set();
      reqs.forEach(r => {
        if (!r.rooms.length) return;
        if (r.rooms.every(ri => rooms[ri].open)) return; // สถานที่โล่งใช้ร่วมกันได้
        if (r.combined) { if (countedCombined.has(r.subjectId)) return; countedCombined.add(r.subjectId); }
        const key = r.rooms.slice().sort((a, b) => a - b).join(',');
        const o = bySet.get(key) || { rooms: r.rooms, need: 0, label: subjects[r.subjectId].roomText };
        o.need += r.periods;
        bySet.set(key, o);
      });
      bySet.forEach(o => {
        const all = supply(o.rooms, teachIdx), soft = supply(o.rooms, softIdx);
        const names = o.rooms.map(ri => rooms[ri].name).join(', ');
        if (o.need > all) errors.push(`ห้องไม่พอ: วิชาที่ใช้ "${o.label}" ต้องการ ${o.need} คาบ แต่ห้องที่ใช้ได้ (${names}) ว่างรวม ${all} คาบ แนะนำ: เพิ่มห้องประเภทนี้ หรือลดช่วงที่ห้องใช้ไม่ได้`);
        else if (o.need > soft) warnings.push(`ห้องเกือบเต็ม: วิชาที่ใช้ "${o.label}" ต้องการ ${o.need} คาบ แต่ห้อง (${names}) ว่างก่อน ${st.softEnd} น. เพียง ${soft} คาบ บางวิชาอาจต้องเรียนหลัง ${st.softEnd} น. แนะนำ: เพิ่มห้องหรือแบ่งวิชาไปใช้ห้องอื่น`);
      });
    }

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
    resolveTeacherSpec, resolveSubjectGroups, expandRange, levelOfGroup, levelsMatch,
    roomMatches, compile, sizeLabel, defaultDailyDepartments, deptOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTModel = api;
})(typeof self !== 'undefined' ? self : this);
