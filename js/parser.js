/* =========================================================================
 * parser.js
 * อ่านไฟล์นำเข้า CSV / Excel (xlsx, xls) / JSON / PDF / TXT
 * แล้วแปลงเป็น dataset รูปแบบเดียวกัน:
 *   { settings, teachers[], groups[], rooms[], subjects[] }
 * รองรับทั้งแบบ "ตารางมีหัวคอลัมน์" และแบบ "ข้อความ ป้ายกำกับ ค่า | ป้ายกำกับ ค่า"
 * ========================================================================= */
(function (root) {
  'use strict';

  const ENTITY_LABEL = { teachers: 'ครูผู้สอน', groups: 'กลุ่มเรียน', rooms: 'ห้องเรียน', subjects: 'รายวิชา' };

  /* ชื่อหัวคอลัมน์/ป้ายกำกับที่รู้จัก (เทียบแบบตัดช่องว่าง ตัวพิมพ์เล็ก) */
  const FIELDS = {
    teachers: {
      name: ['ชื่อครู', 'ชื่อครูผู้สอน', 'ครูผู้สอน', 'ชื่อ-สกุล', 'ชื่อ-นามสกุล', 'ชื่อสกุล', 'ชื่อ', 'ครู', 'teacher', 'teachername', 'teacher_name', 'name'],
      department: ['แผนก', 'แผนกวิชา', 'สังกัด', 'สังกัดแผนก', 'department', 'dept'],
      subjects: ['วิชาที่สอน', 'วิชาที่สอนได้', 'รายวิชาที่สอน', 'subjects', 'subject', 'teach'],
      unavailable: ['เวลาไม่สะดวก', 'เวลาที่ไม่สะดวก', 'ไม่สะดวก', 'ช่วงเวลาไม่สะดวก', 'unavailable', 'unavailability', 'notavailable', 'busy']
    },
    groups: {
      name: ['ชั้นเรียน', 'กลุ่มเรียน', 'ชื่อกลุ่มเรียน', 'ชื่อกลุ่ม', 'กลุ่ม', 'ชั้น', 'ห้องเรียนนักเรียน', 'group', 'groupname', 'class', 'classname', 'name'],
      advisor: ['ครูที่ปรึกษา', 'ที่ปรึกษา', 'อาจารย์ที่ปรึกษา', 'advisor', 'adviser', 'homeroomteacher'],
      level: ['ระดับชั้น', 'ระดับ', 'level'],
      department: ['แผนก', 'แผนกวิชา', 'สาขา', 'สาขาวิชา', 'department', 'dept'],
      students: ['จำนวนนักเรียน', 'นักเรียน', 'students']
    },
    rooms: {
      name: ['ชื่อห้อง', 'ชื่อห้องเรียน', 'ห้อง', 'ห้องเรียน', 'สถานที่', 'room', 'roomname', 'name'],
      type: ['ประเภท', 'ประเภทห้อง', 'ชนิดห้อง', 'type', 'roomtype'],
      unavailable: ['ช่วงที่ใช้ไม่ได้', 'ใช้ไม่ได้', 'เวลาที่ใช้ไม่ได้', 'ช่วงเวลาที่ใช้ไม่ได้', 'ห้ามใช้', 'unavailable', 'notavailable']
    },
    subjects: {
      name: ['ชื่อวิชา', 'รายวิชา', 'ชื่อรายวิชา', 'วิชา', 'subject', 'subjectname', 'course', 'name'],
      code: ['รหัสวิชา', 'รหัส', 'code', 'subjectcode'],
      teachers: ['ครูที่สอนได้', 'ครูผู้สอน', 'ครูที่สอน', 'ผู้สอน', 'ครู', 'teachers', 'teacher'],
      periods: ['จำนวนคาบ', 'จำนวนคาบเรียน', 'จำนวน', 'คาบ', 'คาบเรียน', 'คาบ/สัปดาห์', 'จำนวนชั่วโมง', 'ชั่วโมง', 'ชม.', 'periods', 'hours', 'period'],
      roomType: ['ห้องเรียน', 'ประเภทห้อง', 'ห้องที่ใช้', 'ห้อง', 'สถานที่', 'room', 'roomtype'],
      fixedTime: ['เวลาเรียน', 'เวลาที่กำหนด', 'วันเวลาเรียน', 'เวลา', 'fixedtime', 'time', 'schedule'],
      groups: ['กลุ่มเรียน', 'กลุ่มที่เรียน', 'ชั้นเรียน', 'ระดับชั้น', 'groups', 'classes'],
      combined: ['เรียนรวม', 'combined']
    }
  };
  /* ป้ายกำกับหลักที่บอกชนิดข้อมูลในรูปแบบข้อความ */
  const KEY_LABELS = [
    ['ชื่อครู', 'teachers'], ['ชื่อครูผู้สอน', 'teachers'],
    ['ชั้นเรียน', 'groups'], ['กลุ่มเรียน', 'groups'],
    ['ชื่อห้อง', 'rooms'], ['ชื่อห้องเรียน', 'rooms'],
    ['ชื่อวิชา', 'subjects'], ['รายวิชา', 'subjects'], ['ชื่อรายวิชา', 'subjects']
  ];
  const ORDER = {
    teachers: ['name', 'subjects', 'unavailable'],
    groups: ['name', 'advisor'],
    rooms: ['name', 'type', 'unavailable'],
    subjects: ['name', 'teachers', 'periods', 'roomType', 'fixedTime']
  };
  const SHEET_HINTS = [
    [/ครู|teacher/i, 'teachers'], [/กลุ่ม|ชั้นเรียน|นักเรียน|group|class/i, 'groups'],
    [/ห้อง|สถานที่|room/i, 'rooms'], [/วิชา|แผนการเรียน|subject|course/i, 'subjects']
  ];

  /* คอลัมน์ลำดับที่ ไม่ใช่ข้อมูล ให้ข้ามเสมอ */
  const INDEX_COLS = ['ลำดับที่', 'ลำดับ', 'ลําดับที่', 'ลําดับ', 'ที่', 'no', 'no.', '#', 'ลำดับที', 'index', 'order', 'ครั้งที่'];

  const clean = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v).replace(/ /g, ' ');
    try { s = s.normalize('NFC'); } catch (e) { /* เบราว์เซอร์เก่า */ }
    return s.replace(/[ \t]+/g, ' ').trim();
  };
  const nk = (v) => clean(v).replace(/[\s:：*]+/g, '').toLowerCase();
  const isIndexCol = (v) => INDEX_COLS.indexOf(nk(v)) >= 0;

  /* สระ/วรรณยุกต์ไทย บาง PDF เรียงสลับที่ (เช่น "ครูสามัญ" กลายเป็น "ครูสามญั")
     จึงเทียบข้อความอีกชั้นโดยตัดเครื่องหมายเหล่านี้ออก พร้อมเก็บตำแหน่งเดิมไว้ */
  const THAI_MARK = /[ัิ-ฺ็-๎]/;
  function foldThai(s) {
    const str = String(s || '');
    let text = '';
    const map = [];
    for (let i = 0; i < str.length; i++) {
      if (THAI_MARK.test(str[i])) continue;
      text += str[i]; map.push(i);
    }
    return { text, map };
  }
  const fold = (v) => foldThai(nk(v)).text;
  /** ค้นข้อความแบบไม่สนใจสระ/วรรณยุกต์ คืนช่วงตำแหน่งในข้อความต้นฉบับ */
  function findFolded(hay, needle) {
    const f = foldThai(hay.toLowerCase()), n = foldThai(String(needle || '').toLowerCase()).text;
    if (!n) return null;
    const i = f.text.indexOf(n);
    if (i < 0) return null;
    const start = f.map[i];
    const endIdx = i + n.length - 1;
    const end = (f.map[endIdx] !== undefined ? f.map[endIdx] : hay.length - 1) + 1;
    let e = end;
    while (e < hay.length && THAI_MARK.test(hay[e])) e++;   // เก็บเครื่องหมายที่ตามมาด้วย
    return { start, end: e };
  }

  function emptyDataset() {
    return { settings: {}, teachers: [], groups: [], rooms: [], subjects: [] };
  }

  /* ---------------- CSV ---------------- */
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const delim = [',', ';', '\t', '|'].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  /* ---------------- ค่าตั้งค่าจากข้อความ ---------------- */
  function t2(s) { const m = s.match(/(\d{1,2})[.:](\d{2})/); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; }
  function extractSettings(text, settings) {
    const s = text.replace(/\s+/g, ' ');
    let m;
    if ((m = s.match(/คาบละ\s*(\d+)\s*นาที/))) settings.periodMinutes = parseInt(m[1], 10);
    if ((m = s.match(/คาบที่\s*1\s*(?:ต้อง)?เริ่ม(?:เรียน)?(?:เวลา)?\s*(\d{1,2}[.:]\d{2})/))) settings.dayStart = t2(m[1]);
    if ((m = s.match(/(?:จัดตารางได้|แสดงช่วงเวลา)[^0-9]{0,30}?(?:ตั้งแต่)?\s*(\d{1,2}[.:]\d{2})\s*[-–ถึง]+\s*(\d{1,2}[.:]\d{2})/))) { settings.dayStart = settings.dayStart || t2(m[1]); settings.dayEnd = t2(m[2]); }
    if ((m = s.match(/พัก(?:เที่ยง|กลางวัน)[^0-9]{0,30}(\d{1,2}[.:]\d{2})\s*[-–ถึง]+\s*(\d{1,2}[.:]\d{2})/))) { settings.lunchStart = t2(m[1]); settings.lunchEnd = t2(m[2]); }
    if ((m = s.match(/ไม่ควรเรียนเกิน\s*(?:เวลา)?\s*(\d{1,2}[.:]\d{2})/))) settings.softEnd = t2(m[1]);
    if ((m = s.match(/ภาคเรียนที่\s*(\d\s*\/\s*\d{4})/))) settings.term = m[1].replace(/\s/g, '');
    const dd = [];
    const re = /ครู\s*แผนก(?:วิชา)?\s*([^\s|,]+?)\s*ทุกคนต้องมี(?:ชั่วโมง|คาบ)สอนทุกวัน/g;
    while ((m = re.exec(s)) !== null) dd.push(m[1]);
    if (dd.length) settings.dailyDepartments = Array.from(new Set(dd));
    return settings;
  }

  /* ---------------- หัวคอลัมน์ ---------------- */
  function aliasField(entity, cell, exact) {
    const k = nk(cell);
    if (!k || isIndexCol(cell)) return null;
    const f = FIELDS[entity];
    for (const field in f) if (f[field].some(a => nk(a) === k)) return field;
    if (exact) return null;
    for (const field in f) if (f[field].some(a => nk(a).length >= 3 && k.startsWith(nk(a)))) return field;
    return null;
  }
  function detectHeader(cells, hint) {
    const filled = cells.map(clean);
    const nonEmpty = filled.filter(Boolean);
    if (nonEmpty.length < 2) return null;
    let best = null;
    for (const entity of Object.keys(FIELDS)) {
      const map = {};
      let score = 0;
      const used = new Set();
      filled.forEach((c, i) => {
        if (!c) return;
        const f = aliasField(entity, c, true);
        if (f && !used.has(f)) { map[i] = f; used.add(f); score++; }
      });
      if (!used.has('name')) {
        // หัวคอลัมน์แรกที่ไม่ใช่คอลัมน์ลำดับ มักเป็นชื่อ
        const fi = filled.findIndex(c => c && !isIndexCol(c));
        if (score >= 2 && fi >= 0 && map[fi] === undefined) { map[fi] = 'name'; used.add('name'); }
      }
      const order = Object.keys(map).map(Number).sort((a, b) => a - b).map(i => map[i]);
      const indexCol = filled.length > 0 && isIndexCol(filled[0]);
      if (score >= 2 && used.has('name')) {
        let bonus = 0;
        if (entity === hint) bonus += 1.5;
        // หัวคอลัมน์เฉพาะ
        const keys = filled.map(nk);
        if (entity === 'teachers' && keys.some(k => k.includes('ไม่สะดวก') || k === 'ชื่อครู')) bonus += 2;
        if (entity === 'groups' && keys.some(k => k.includes('ที่ปรึกษา') || k === 'ชั้นเรียน')) bonus += 2;
        if (entity === 'rooms' && keys.some(k => k.includes('ใช้ไม่ได้') || k === 'ชื่อห้อง' || k.includes('ประเภท'))) bonus += 2;
        if (entity === 'subjects' && keys.some(k => k.includes('คาบ') || k === 'ชื่อวิชา' || k.includes('ชั่วโมง'))) bonus += 2;
        const total = score + bonus;
        if (!best || total > best.score) best = { entity, map, order, indexCol, ncols: cells.length, score: total };
      }
    }
    return best;
  }

  /** แปลงแถวข้อมูลเป็นเรคคอร์ด: ใช้ตำแหน่งคอลัมน์ก่อน ถ้าไม่ตรงจึงไล่จากซ้ายไปขวา */
  function recordFromRow(header, cells) {
    const byPos = {};
    if (cells.length === header.ncols) {
      Object.keys(header.map).forEach(i => { const v = clean(cells[i]); if (v) byPos[header.map[i]] = v; });
      if (byPos.name && !/^\d+$/.test(byPos.name)) return byPos;
    }
    let arr = cells.map(clean);
    while (arr.length && !arr[arr.length - 1]) arr.pop();
    if (header.indexCol && arr.length > 1 && /^\d+$/.test(arr[0])) arr = arr.slice(1);
    const bySeq = {};
    header.order.forEach((f, i) => { if (arr[i]) bySeq[f] = arr[i]; });
    if (bySeq.name && !/^\d+$/.test(bySeq.name)) return bySeq;
    return byPos.name ? byPos : bySeq;
  }

  /** เรคคอร์ดรายวิชาใช้ได้หรือยัง (ต้องมีชื่อ จำนวนคาบ และห้อง) */
  function blankish(v) {
    const t = clean(v);
    return !t || /^[-–—]+$/.test(t);
  }
  function subjectOk(rec) {
    return !!(rec && clean(rec.name) && /\d/.test(String(rec.periods || '')) && !blankish(rec.roomType));
  }

  /* ---------------- รูปแบบ "ป้าย ค่า | ป้าย ค่า" ---------------- */
  function splitLabel(cell, entity) {
    const c = clean(cell);
    const f = FIELDS[entity];
    let bestLen = 0, bestField = null, bestVal = null;
    for (const field in f) {
      for (const a of f[field]) {
        if (a.length < 2 || /^[a-z]/i.test(a) && a.length < 4) continue;
        if (c.toLowerCase().startsWith(a.toLowerCase())) {
          const rest = c.slice(a.length);
          if (rest === '' || /^[\s:：=]/.test(rest)) {
            if (a.length > bestLen) { bestLen = a.length; bestField = field; bestVal = rest.replace(/^[\s:：=]+/, '').trim(); }
          }
        }
      }
    }
    return bestField ? { field: bestField, value: bestVal } : null;
  }
  function parseKV(cells) {
    const parts = cells.map(clean).filter(Boolean);
    if (!parts.length) return null;
    const head = parts[0];
    let entity = null;
    for (const [label, ent] of KEY_LABELS) {
      if (head.startsWith(label) && /^[\s:：]/.test(head.slice(label.length) || ' ') && head.length > label.length) { entity = ent; break; }
    }
    if (!entity) return null;
    const rec = {};
    const order = ORDER[entity];
    parts.forEach((p, i) => {
      const lab = splitLabel(p, entity);
      if (lab && !(lab.field in rec)) { rec[lab.field] = lab.value; return; }
      // ไม่มีป้าย -> ใส่ตามลำดับตำแหน่ง
      let f = order[i];
      if (!f || f in rec) f = order.find(x => !(x in rec));
      if (f) rec[f] = p;
    });
    if (!rec.name) return null;
    return { entity, rec };
  }

  function isTotalRow(name) { return /^(รวม|total|sum)/i.test(clean(name)); }

  /* -------------------------------------------------------------------
   * อ่านรายวิชาจาก "ข้อความทั้งแถว" โดยไม่พึ่งตำแหน่งคอลัมน์
   * ใช้เมื่ออ่านจาก PDF ที่คอลัมน์ติดกันจนแยกไม่ออก
   * เช่น "8 พื้นฐานระบบสารสนเทศ ปวช.1 ครูคอม3 2 ห้องทฤษฎี"
   * ----------------------------------------------------------------- */
  const DAY_WORDS = 'จันทร์|อังคาร|พุธ|พฤหัสบดี|พฤหัส|ศุกร์|เสาร์|อาทิตย์|ทุกวัน';
  const TEACHER_HINT = /ที่ปรึกษา|คนใดก็ได้|ใครก็ได้|คนไหนก็ได้|ทุกคน|แผนก/;

  function parseSubjectFromText(text, ds) {
    let s = clean(text).replace(/^\d+\s*[.)]?\s+/, '').replace(/\s*\|\s*/g, ' ');
    if (!s || isTotalRow(s)) return null;
    const out = {};

    // 1) เวลาเรียนที่กำหนด เช่น "พุธ 15.00-17.00"
    const tm = s.match(new RegExp('((?:' + DAY_WORDS + ')[^|]{0,12}?\\d{1,2}[.:]\\d{2}\\s*[-–—]\\s*\\d{1,2}[.:]\\d{2})'));
    if (tm) { out.fixedTime = clean(tm[1]); s = clean(s.replace(tm[1], ' ')); }

    // 2) ห้องเรียน: หาคำที่ตรงกับชื่อหรือประเภทห้องที่รู้จัก เอาตัวที่อยู่ขวาสุด
    const cands = [];
    (ds.rooms || []).forEach(r => { if (clean(r.type)) cands.push(clean(r.type)); if (clean(r.name)) cands.push(clean(r.name)); });
    ['ห้องคอมพิวเตอร์', 'ห้องปฏิบัติการ', 'ห้องทฤษฎี', 'ห้องเรียน', 'สนาม'].forEach(c => cands.push(c));
    let room = null;
    cands.forEach(c => {
      const hit = findFolded(s, c);
      if (hit && (!room || hit.start > room.start || (hit.start === room.start && hit.end > room.end))) room = hit;
    });
    if (!room) return null;
    let roomText = s.slice(room.start, room.end);
    let after = s.slice(room.end);
    const comb = after.match(/^\s*\(([^)]*)\)/);          // เช่น สนาม(เรียนรวม)
    if (comb) { roomText += '(' + comb[1] + ')'; after = after.slice(comb[0].length); }
    const tail = after.match(/^\s*\d+\s*$/);               // บางแบบวางจำนวนคาบไว้หลังห้อง
    out.roomType = clean(roomText);
    let left = clean(s.slice(0, room.start));
    if (tail) out.periods = clean(tail[0]);

    // 3) จำนวนคาบ: ตัวเลขเดี่ยวตัวขวาสุดในส่วนที่เหลือ
    if (!out.periods) {
      const nums = [];
      const re = /(^|\s)(\d{1,2})(\s|$)/g;
      let m;
      while ((m = re.exec(left)) !== null) nums.push({ v: m[2], i: m.index + m[1].length });
      if (nums.length) {
        const last = nums[nums.length - 1];
        out.periods = last.v;
        left = clean(left.slice(0, last.i) + ' ' + left.slice(last.i + last.v.length));
      }
    }

    // 4) ครูผู้สอน: หาตำแหน่งซ้ายสุดที่เป็นชื่อครูหรือคำบอกใบ้ แล้วตัดจากตรงนั้นถึงท้าย
    let cut = -1;
    const mark = (hit) => { if (hit && (cut < 0 || hit.start < cut)) cut = hit.start; };
    (ds.teachers || []).forEach(t => mark(findFolded(left, clean(t.name))));
    ['ครูที่ปรึกษา', 'ที่ปรึกษา'].forEach(w => mark(findFolded(left, w)));
    const hint = left.search(TEACHER_HINT);
    if (hint >= 0) {
      const sp = left.lastIndexOf(' ', hint);
      mark({ start: sp > 0 ? sp + 1 : hint });
    }
    if (cut > 0) { out.teachers = clean(left.slice(cut)); left = clean(left.slice(0, cut)); }
    else if (cut === 0) { out.teachers = clean(left); left = ''; }

    out.name = clean(left);
    if (!out.name || !out.periods) return null;
    return out;
  }

  /**
   * ประมวลผลแถวข้อมูล (จาก CSV/Excel/ข้อความ) เป็น dataset
   */
  function processRows(rows, ds, sheetName) {
    let hint = null;
    for (const [re, ent] of SHEET_HINTS) if (sheetName && re.test(sheetName)) { hint = ent; break; }
    let header = null;
    let dept = '';
    let section = hint;
    for (const raw of rows) {
      const cells = (raw || []).map(clean);
      const nonEmpty = cells.filter(Boolean);
      if (!nonEmpty.length) continue;   // แถวว่าง: ไม่ล้างหัวคอลัมน์ เผื่อตารางต่อหน้าถัดไป
      const joined = nonEmpty.join(' ');

      // บริบทแผนกของครู เช่น "ครูแผนกวิชาคอมพิวเตอร์" (อยู่กลางตารางได้ ไม่ล้างหัวคอลัมน์)
      if (nonEmpty.length === 1) {
        const f = foldThai(joined);
        const dm = f.text.match(/^(?:คร|ครู|อาจารย)?\s*แผนก(?:วชา)?\s*(\S.*)$/);
        if (dm) {
          const at = dm.index + dm[0].length - dm[1].length;
          dept = clean(joined.slice(f.map[at] !== undefined ? f.map[at] : 0));
          if (!header) section = 'teachers';
          continue;
        }
      }
      // หัวข้อส่วน เช่น "1) ข้อมูลครูผู้สอน" หรือ "ข้อมูลห้องปฏิบัติการ (สถานที่)"
      if (nonEmpty.length === 1) {
        const fj = fold(joined);
        const numbered = /^\s*\d+\s*[).]\s*\S/.test(joined);
        const titled = /^(ข้อมูล|ตาราง|รายการ|รายชื่อ|ส่วนที่|ตอนที่|บัญชี)/.test(joined) || /^(ขอมล|ตาราง|รายการ|รายชอ)/.test(fj);
        let hit = null;
        for (const [re, ent] of SHEET_HINTS) if (re.test(joined) || re.test(fj)) { hit = ent; break; }
        if (numbered || (titled && hit)) {
          if (hit) section = hit;
          header = null; dept = section === 'teachers' ? dept : '';
          continue;
        }
      }

      const kv = parseKV(cells);
      if (kv) {
        if (kv.entity === 'teachers' && dept && !kv.rec.department) kv.rec.department = dept;
        pushRecord(ds, kv.entity, kv.rec);
        continue;
      }
      const h = detectHeader(cells, section || hint);
      if (h) { header = h; section = h.entity; continue; }

      const entity = header ? header.entity : section;
      let rec = header ? recordFromRow(header, cells) : null;

      // รายวิชา: ถ้าคอลัมน์เพี้ยน (พบบ่อยใน PDF) ให้อ่านจากข้อความทั้งแถวแทน
      if (entity === 'subjects' && !subjectOk(rec)) {
        const alt = parseSubjectFromText(joined, ds);
        if (alt) rec = alt;
      }
      if (!rec || !rec.name || isTotalRow(rec.name)) continue;
      // แถวต่อเนื่องของหัวตารางที่ตัดบรรทัด เช่น "คาบ" ใต้ "จำนวน"
      if (Object.keys(rec).length === 1 && nonEmpty.length === 1 && aliasField(entity, rec.name, true)) continue;
      if (entity === 'teachers' && dept && !rec.department) rec.department = dept;
      if (entity) pushRecord(ds, entity, rec);
    }
    return ds;
  }

  /* รายวิชาชื่อซ้ำแต่คนละครู/คนละกลุ่ม ถือเป็นคนละรายการ */
  function recordKey(entity, rec) {
    const base = nk(rec.name);
    if (entity === 'subjects') return base + '|' + nk(rec.teachers || '') + '|' + nk(rec.groups || '');
    return base;
  }

  function pushRecord(ds, entity, rec) {
    const name = clean(rec.name);
    if (!name || isTotalRow(name)) return;
    const list = ds[entity];
    const key = recordKey(entity, rec);
    const ex = list.find(x => recordKey(entity, x) === key);
    const out = {};
    for (const k in rec) out[k] = clean(rec[k]);
    if (ex) { for (const k in out) if (out[k] && out[k] !== '-') ex[k] = out[k]; else if (!(k in ex)) ex[k] = out[k]; }
    else list.push(out);
  }

  /* ---------------- ข้อความ (PDF/TXT) ---------------- */
  function processText(text, ds) {
    extractSettings(text, ds.settings);
    const lines = text.split(/\r?\n/);
    const rows = lines.map(line => {
      if (line.includes('|')) return line.split('|');
      if (line.includes('\t')) return line.split('\t');
      if (/\S\s{3,}\S/.test(line)) return line.split(/\s{3,}/);
      return [line];
    });
    return processRows(rows, ds, '');
  }

  /* ---------------- JSON ---------------- */
  function valueToText(v) {
    if (v === null || v === undefined) return '';
    if (Array.isArray(v)) return v.map(valueToText).filter(Boolean).join(', ');
    if (typeof v === 'object') {
      const day = v.day || v.วัน || '';
      const st = v.start || v.เริ่ม || v.from || '';
      const en = v.end || v.สิ้นสุด || v.to || '';
      if (day || st) return `${day} ${st}${en ? '-' + en : ''}`.trim();
      if (v.name) return String(v.name);
      return Object.values(v).map(valueToText).join(' ');
    }
    return String(v);
  }
  function mapObject(entity, obj) {
    const rec = {};
    for (const k in obj) {
      const f = aliasField(entity, k, false) || (k in FIELDS[entity] ? k : null);
      if (f && !(f in rec)) rec[f] = valueToText(obj[k]);
    }
    return rec;
  }
  const ENTITY_KEYS = {
    teachers: ['teachers', 'teacher', 'ครู', 'ครูผู้สอน', 'ข้อมูลครูผู้สอน', 'ข้อมูลครู'],
    groups: ['groups', 'group', 'classes', 'กลุ่มเรียน', 'ข้อมูลกลุ่มเรียน', 'ชั้นเรียน', 'นักเรียน'],
    rooms: ['rooms', 'room', 'ห้อง', 'ห้องเรียน', 'ข้อมูลห้องปฏิบัติการ', 'ห้องปฏิบัติการ', 'สถานที่'],
    subjects: ['subjects', 'subject', 'courses', 'รายวิชา', 'วิชา', 'แผนการเรียน', 'ข้อมูลรายวิชา']
  };
  function guessEntity(obj) {
    const keys = Object.keys(obj).map(nk);
    if (keys.some(k => k.includes('ไม่สะดวก') || k === 'ชื่อครู' || k === 'unavailable' && !keys.includes('type'))) return 'teachers';
    if (keys.some(k => k.includes('ที่ปรึกษา') || k === 'advisor' || k === 'ชั้นเรียน')) return 'groups';
    if (keys.some(k => k.includes('คาบ') || k === 'periods' || k === 'ชื่อวิชา' || k === 'hours')) return 'subjects';
    if (keys.some(k => k.includes('ประเภท') || k === 'type' || k === 'ชื่อห้อง')) return 'rooms';
    return null;
  }
  function processJSON(data, ds) {
    const visit = (node, keyHint, depth) => {
      if (depth > 5 || node === null || node === undefined) return;
      if (Array.isArray(node)) {
        node.forEach(item => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const ent = keyHint || guessEntity(item);
            if (ent) {
              const rec = mapObject(ent, item);
              if (ent === 'teachers' && !rec.department && item._department) rec.department = item._department;
              pushRecord(ds, ent, rec);
            } else visit(item, null, depth + 1);
          }
        });
        return;
      }
      if (typeof node === 'object') {
        for (const k in node) {
          const key = nk(k);
          if (/^(settings|ตั้งค่า|การตั้งค่า|config)$/.test(key) && typeof node[k] === 'object') { Object.assign(ds.settings, node[k]); continue; }
          let ent = null;
          for (const e in ENTITY_KEYS) if (ENTITY_KEYS[e].some(a => nk(a) === key)) { ent = e; break; }
          const v = node[k];
          if (ent && v && typeof v === 'object' && !Array.isArray(v)) {
            // รูปแบบแยกตามแผนก เช่น { "คอมพิวเตอร์": [...], "สามัญ": [...] }
            for (const sub in v) {
              if (Array.isArray(v[sub])) {
                v[sub].forEach(it => {
                  if (it && typeof it === 'object') {
                    const rec = mapObject(ent, it);
                    if (ent === 'teachers' && !rec.department) rec.department = sub.replace(/^(ครู)?แผนก(วิชา)?/, '');
                    pushRecord(ds, ent, rec);
                  }
                });
              }
            }
          } else if (ent || Array.isArray(v)) visit(v, ent, depth + 1);
          else if (typeof v === 'string' && /หมายเหตุ|note|เงื่อนไข/i.test(k)) extractSettings(v, ds.settings);
          else if (typeof v === 'object') visit(v, null, depth + 1);
        }
      }
    };
    visit(data, null, 0);
    return ds;
  }

  /* ---------------- Word (.docx) ---------------- */
  /* .docx คือไฟล์ ZIP อ่านด้วยความสามารถของเบราว์เซอร์เอง ไม่ต้องโหลดไลบรารีเพิ่ม */
  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('เบราว์เซอร์นี้ยังอ่านไฟล์ Word ไม่ได้ กรุณาอัปเดตเบราว์เซอร์ หรือบันทึกเป็น PDF/CSV แล้วนำเข้าใหม่');
    }
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readZipEntry(file, wanted) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ไฟล์ Word เสียหายหรือไม่ใช่ไฟล์ .docx');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    for (let i = 0; i < count; i++) {
      if (off + 46 > buf.length || dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const cmtLen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = new TextDecoder('utf-8').decode(buf.subarray(off + 46, off + 46 + nameLen));
      if (name === wanted) {
        const lNameLen = dv.getUint16(lho + 26, true);
        const lExtraLen = dv.getUint16(lho + 28, true);
        const start = lho + 30 + lNameLen + lExtraLen;
        const data = buf.subarray(start, start + csize);
        return method === 0 ? data : await inflateRaw(data);
      }
      off += 46 + nameLen + extraLen + cmtLen;
    }
    return null;
  }

  function docxRows(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('อ่านโครงสร้างไฟล์ Word ไม่ได้');
    const kids = (node, local) => Array.from(node.childNodes).filter(c => c.localName === local);
    const body = Array.from(doc.documentElement.childNodes).find(c => c.localName === 'body');
    if (!body) throw new Error('ไม่พบเนื้อหาในไฟล์ Word');
    const textOf = (node) => {
      let out = '';
      (function walk(n) {
        Array.from(n.childNodes).forEach(c => {
          if (c.localName === 't') out += c.textContent || '';
          else if (c.localName === 'tab' || c.localName === 'br' || c.localName === 'cr') out += ' ';
          else if (c.childNodes && c.childNodes.length) walk(c);
        });
      })(node);
      return out;
    };
    const rows = [];
    Array.from(body.childNodes).forEach(el => {
      if (el.localName === 'p') {
        const t = clean(textOf(el));
        if (t) rows.push([t]);
      } else if (el.localName === 'tbl') {
        rows.push([]);
        kids(el, 'tr').forEach(tr => {
          const cells = kids(tr, 'tc').map(tc => clean(kids(tc, 'p').map(textOf).join(' ')));
          if (cells.some(Boolean)) rows.push(cells);
        });
        rows.push([]);
      }
    });
    return rows;
  }

  async function readDocx(file, ds) {
    const bytes = await readZipEntry(file, 'word/document.xml');
    if (!bytes) throw new Error('ไม่พบเนื้อหาในไฟล์ Word (word/document.xml)');
    const xml = new TextDecoder('utf-8').decode(bytes);
    const rows = docxRows(xml);
    extractSettings(rows.map(r => r.join(' ')).join('\n'), ds.settings);
    processRows(rows, ds, file.name || '');
    return rows;
  }

  /* ---------------- ไฟล์ (เบราว์เซอร์) ---------------- */
  async function readFile(file, ds, libs) {
    const name = file.name || 'file';
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'json') {
      const text = await file.text();
      processJSON(JSON.parse(text.replace(/^﻿/, '')), ds);
      return { type: 'JSON' };
    }
    if (ext === 'csv' || ext === 'tsv') {
      const text = await file.text();
      extractSettings(text, ds.settings);
      processRows(parseCSV(text), ds, name);
      return { type: 'CSV' };
    }
    if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'ods') {
      const XLSX = await libs.xlsx();
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      wb.SheetNames.forEach(sn => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
        extractSettings(rows.map(r => r.join(' ')).join('\n'), ds.settings);
        processRows(rows, ds, sn);
      });
      return { type: 'Excel', sheets: wb.SheetNames.length };
    }
    if (ext === 'docx') {
      const rows = await readDocx(file, ds);
      return { type: 'Word', text: rows.map(r => r.join(' | ')).join('\n') };
    }
    if (ext === 'doc') {
      throw new Error('ไฟล์ .doc รุ่นเก่ายังอ่านไม่ได้ กรุณาเปิดใน Word แล้วบันทึกเป็น .docx หรือ PDF');
    }
    if (ext === 'pdf') {
      const pdfjs = await libs.pdf();
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;
      const rows = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        if (i > 1) rows.push([]);
        rows.push(...pdfPageToRows(tc.items));
      }
      const text = rows.map(r => r.filter(Boolean).join(' | ')).join('\n');
      extractSettings(text, ds.settings);
      processRows(rows, ds, name);
      return { type: 'PDF', pages: doc.numPages, text };
    }
    if (ext === 'txt' || ext === 'md') {
      processText(await file.text(), ds);
      return { type: 'ข้อความ' };
    }
    throw new Error(`ไม่รองรับไฟล์ .${ext}`);
  }

  /* -------------------------------------------------------------------
   * แปลงข้อความใน PDF หนึ่งหน้า เป็นตาราง (array ของแถว แต่ละแถวเป็น array ของเซลล์)
   * วิธี: จัดชิ้นข้อความเป็นบรรทัดตามแกน y -> รวมเป็นก้อนข้อความ (segment)
   *       -> หาเส้นแบ่งคอลัมน์จาก "ช่องว่างแนวตั้งที่ไม่มีตัวอักษรเลย"
   *       -> วางแต่ละก้อนลงคอลัมน์ตามจุดกึ่งกลาง (รองรับทั้งชิดซ้ายและกึ่งกลาง)
   * ----------------------------------------------------------------- */
  function pdfPageToRows(items) {
    const lines = [];
    items.forEach(it => {
      if (!it.str || !it.str.trim()) return;
      const x = it.transform[4], y = it.transform[5];
      const h = Math.abs(it.transform[3]) || it.height || 10;
      let line = lines.find(r => Math.abs(r.y - y) <= Math.max(2, h * 0.5));
      if (!line) { line = { y, h, items: [] }; lines.push(line); }
      line.items.push({ x, w: it.width || 0, s: it.str, h });
      line.h = Math.max(line.h, h);
    });
    lines.sort((a, b) => b.y - a.y);
    if (!lines.length) return [];

    // รวมชิ้นข้อความที่อยู่ติดกันเป็นก้อนเดียว
    lines.forEach(line => {
      line.items.sort((a, b) => a.x - b.x);
      const segs = [];
      let cur = null, end = null;
      line.items.forEach(it => {
        const gap = end === null ? 0 : it.x - end;
        if (cur && gap <= Math.max(2, it.h * 1.15)) {
          cur.text += (gap > it.h * 0.16 ? ' ' : '') + it.s;
          cur.x1 = Math.max(cur.x1, it.x + (it.w || 0));
        } else {
          cur = { x0: it.x, x1: it.x + (it.w || 0), text: it.s };
          segs.push(cur);
        }
        end = it.x + (it.w || 0);
      });
      segs.forEach(s => { s.text = clean(s.text); });
      line.segs = segs.filter(s => s.text);
    });

    const avgH = lines.reduce((a, l) => a + l.h, 0) / lines.length;
    const isHeading = (l) => /^\s*\d+\s*[).]\s*\S/.test(l.segs.map(s => s.text).join(' '));

    // แบ่งเป็นบล็อก: ขึ้นบล็อกใหม่เมื่อเว้นบรรทัดห่างมาก หรือเจอหัวข้อ "1) ..."
    const blocks = [];
    let block = [];
    lines.forEach((l, i) => {
      const prev = lines[i - 1];
      const bigGap = prev && (prev.y - l.y) > avgH * 2.4;
      if (block.length && (bigGap || isHeading(l))) { blocks.push(block); block = []; }
      block.push(l);
    });
    if (block.length) blocks.push(block);

    const out = [];
    blocks.forEach((blk, bi) => {
      if (bi) out.push([]);                       // แถวว่างคั่นบล็อก เพื่อให้ตรวจหัวคอลัมน์ใหม่
      const multi = blk.filter(l => l.segs.length >= 2);
      if (multi.length < 2) { blk.forEach(l => out.push(l.segs.map(s => s.text))); return; }

      // หาเส้นแบ่งคอลัมน์จากช่องว่างแนวตั้ง (ใช้เฉพาะบรรทัดที่มีหลายก้อน)
      let maxX = 0;
      multi.forEach(l => l.segs.forEach(s => { if (s.x1 > maxX) maxX = s.x1; }));
      maxX = Math.ceil(maxX) + 2;
      const occ = new Uint8Array(maxX + 2);
      multi.forEach(l => l.segs.forEach(s => {
        const a = Math.max(0, Math.floor(s.x0)), b = Math.min(maxX, Math.ceil(s.x1));
        for (let x = a; x < b; x++) occ[x] = 1;
      }));
      const minGap = Math.max(5, avgH * 0.85);
      const bounds = [];
      let runStart = -1;
      for (let x = 0; x <= maxX; x++) {
        if (!occ[x]) { if (runStart < 0) runStart = x; }
        else {
          if (runStart > 0 && x - runStart >= minGap) bounds.push((runStart + x) / 2);
          runStart = -1;
        }
      }
      const colOf = (c) => { let i = 0; while (i < bounds.length && c > bounds[i]) i++; return i; };
      blk.forEach(l => {
        if (l.segs.length < 2) { out.push(l.segs.map(s => s.text)); return; }
        const row = new Array(bounds.length + 1).fill('');
        l.segs.forEach(s => {
          const i = colOf((s.x0 + s.x1) / 2);
          row[i] = row[i] ? row[i] + ' ' + s.text : s.text;
        });
        out.push(row);
      });
    });
    return out;
  }

  function summarize(ds) {
    return {
      teachers: ds.teachers.length, groups: ds.groups.length, rooms: ds.rooms.length, subjects: ds.subjects.length
    };
  }

  const api = {
    FIELDS, ENTITY_LABEL, emptyDataset, parseCSV, processRows, processText, processJSON,
    extractSettings, readFile, pdfPageToRows, docxRows, summarize, pushRecord
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTParser = api;
})(typeof self !== 'undefined' ? self : this);
