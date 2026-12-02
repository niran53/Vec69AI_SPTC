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
      periods: ['จำนวนคาบ', 'คาบ', 'คาบ/สัปดาห์', 'จำนวนชั่วโมง', 'ชั่วโมง', 'ชม.', 'periods', 'hours', 'period'],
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

  const clean = (v) => (v === null || v === undefined) ? '' : String(v).replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
  const nk = (v) => clean(v).replace(/[\s:：*]+/g, '').toLowerCase();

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
    if (!k) return null;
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
        // หัวคอลัมน์แรกมักเป็นชื่อ
        const fi = filled.findIndex(Boolean);
        if (score >= 2 && map[fi] === undefined) { map[fi] = 'name'; used.add('name'); }
      }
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
        if (!best || total > best.score) best = { entity, map, score: total };
      }
    }
    return best;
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
      if (!nonEmpty.length) { header = null; continue; }
      const joined = nonEmpty.join(' ');

      // บริบทแผนกของครู เช่น "ครูแผนกวิชาคอมพิวเตอร์"
      const dm = joined.match(/^ครู\s*แผนก(?:วิชา)?\s*([^\s|,]+)\s*$/);
      if (dm && nonEmpty.length === 1) { dept = dm[1]; section = 'teachers'; header = null; continue; }
      // หัวข้อส่วน เช่น "1) ข้อมูลครูผู้สอน"
      if (nonEmpty.length === 1 && /^\s*\d+\s*[).]\s*/.test(joined)) {
        for (const [re, ent] of SHEET_HINTS) if (re.test(joined)) { section = ent; break; }
        header = null; dept = section === 'teachers' ? dept : '';
        continue;
      }

      const kv = parseKV(cells);
      if (kv) {
        if (kv.entity === 'teachers' && dept && !kv.rec.department) kv.rec.department = dept;
        pushRecord(ds, kv.entity, kv.rec);
        continue;
      }
      const h = detectHeader(cells, section || hint);
      if (h) { header = h; section = h.entity; continue; }
      if (header) {
        const rec = {};
        Object.keys(header.map).forEach(i => { const v = cells[i]; if (v !== undefined && v !== '') rec[header.map[i]] = v; });
        if (!rec.name || isTotalRow(rec.name)) continue;
        if (header.entity === 'teachers' && dept && !rec.department) rec.department = dept;
        pushRecord(ds, header.entity, rec);
      }
    }
    return ds;
  }

  function pushRecord(ds, entity, rec) {
    const name = clean(rec.name);
    if (!name || isTotalRow(name)) return;
    const list = ds[entity];
    const key = nk(name);
    const ex = list.find(x => nk(x.name) === key);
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
    if (ext === 'pdf') {
      const pdfjs = await libs.pdf();
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;
      const lines = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        lines.push(...pdfItemsToLines(tc.items));
      }
      processText(lines.join('\n'), ds);
      return { type: 'PDF', pages: doc.numPages, text: lines.join('\n') };
    }
    if (ext === 'txt' || ext === 'md') {
      processText(await file.text(), ds);
      return { type: 'ข้อความ' };
    }
    throw new Error(`ไม่รองรับไฟล์ .${ext}`);
  }

  /* จัดข้อความใน PDF เป็นบรรทัด: กลุ่มตามแกน y เรียงตาม x และแทรก | เมื่อช่องว่างกว้าง (เช่น เซลล์ตาราง) */
  function pdfItemsToLines(items) {
    const rows = [];
    items.forEach(it => {
      if (!it.str || !it.str.trim()) return;
      const x = it.transform[4], y = it.transform[5];
      const h = Math.abs(it.transform[3]) || it.height || 10;
      let row = rows.find(r => Math.abs(r.y - y) <= Math.max(2, h * 0.4));
      if (!row) { row = { y, h, items: [] }; rows.push(row); }
      row.items.push({ x, w: it.width || 0, s: it.str, h });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows.map(r => {
      r.items.sort((a, b) => a.x - b.x);
      let out = '', end = null;
      r.items.forEach(it => {
        if (end !== null) {
          const gap = it.x - end;
          if (gap > it.h * 1.8) out += ' | ';
          else if (gap > it.h * 0.15) out += ' ';
        }
        out += it.s;
        end = it.x + it.w;
      });
      return out.replace(/\s*\|\s*\|\s*/g, ' | ');
    });
  }

  function summarize(ds) {
    return {
      teachers: ds.teachers.length, groups: ds.groups.length, rooms: ds.rooms.length, subjects: ds.subjects.length
    };
  }

  const api = {
    FIELDS, ENTITY_LABEL, emptyDataset, parseCSV, processRows, processText, processJSON,
    extractSettings, readFile, pdfItemsToLines, summarize, pushRecord
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TTParser = api;
})(typeof self !== 'undefined' ? self : this);
