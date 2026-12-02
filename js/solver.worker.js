/* =========================================================================
 * solver.worker.js
 * ตัวจัดตารางอัตโนมัติ ทำงานใน Web Worker (ไม่ทำให้หน้าเว็บค้าง)
 *
 * ขั้นที่ 1  Iterative Forward Search (IFS) - วางคาบเรียนทีละบล็อก
 *            ถ้าชนจะถอนบล็อกที่ขัดแย้งออกแล้ววางใหม่ จนครบทุกบล็อก
 *            (เงื่อนไขบังคับ: กลุ่ม/ครู/ห้องไม่ซ้อน, ประเภทห้อง, ห้องที่ใช้ไม่ได้,
 *             เวลาที่กำหนด, เรียนรวม, ไม่คร่อมพักเที่ยง)
 * ขั้นที่ 2  Simulated Annealing - ย้าย/สลับคาบ เปลี่ยนครู เปลี่ยนห้อง
 *            เพื่อลดการละเมิดเงื่อนไข "ถ้าเป็นไปได้" และบังคับให้ครูมีสอนทุกวัน
 * ========================================================================= */
/* global importScripts, TTConstraints */
'use strict';

if (typeof importScripts === 'function') importScripts('constraints.js');

const WEIGHT = {
  LATE: 120,      // เรียนหลังเวลาเลิก (ต่อคาบ)
  UNAV: 90,       // ครูสอนช่วงไม่สะดวก (ต่อคาบ)
  GAP: 100,       // ว่างคั่นเกิน 2 คาบ (ต่อครั้ง)
  FIRST: 80,      // ไม่มีเรียนคาบแรก (ต่อวัน)
  SPLIT: 70,      // ฉีกคาบเรียน (ต่อช่วงที่เกิน)
  DAILY: 2000,    // ครูแผนกที่กำหนดไม่มีสอนในวันนั้น (บังคับ)
  ROOMCHG: 5000,  // ห้องเปลี่ยนกลางช่วงเรียนต่อเนื่อง (บังคับ)
  UNPLACED: 20000,// คาบที่ยังจัดไม่ได้ (บังคับ)
  HOLE: 2,        // คาบว่างคั่นทั่วไป (คุณภาพ)
  TLOAD: 1        // ภาระครูไม่สมดุลรายวัน (คุณภาพ)
};

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function solve(model, opt, report) {
  const t0 = now();
  const seed = opt.seed >>> 0;
  const rng = mulberry32(seed || 1);
  const timeLimit = Math.max(2, opt.timeLimit || 30) * 1000;
  const { D, P, periods, teachers, groups, rooms, subjects, reqs } = model;
  const S = D * P, G = groups.length, T = teachers.length, R = rooms.length;
  const sess = periods.map(p => p.session);
  const late = periods.map(p => p.late);
  const firstIdx = periods.findIndex(p => !p.isLunch);
  const rint = (n) => Math.floor(rng() * n);

  /* ---------- บล็อกการเรียน ---------- */
  let maxLen = 0;
  {
    let run = 0;
    for (let p = 0; p < P; p++) {
      if (!periods[p].isLunch && !periods[p].late) { run++; maxLen = Math.max(maxLen, run); } else run = 0;
    }
    if (!maxLen) maxLen = 4;
  }
  function chunks(n, limit) {
    if (n <= limit) return [n];
    const k = Math.ceil(n / limit), out = [];
    let rest = n;
    for (let i = 0; i < k; i++) { const c = Math.ceil(rest / (k - i)); out.push(c); rest -= c; }
    return out;
  }
  function runsOf(slots) {
    const s = slots.slice().sort((a, b) => a - b), out = [];
    let cur = null;
    for (const x of s) {
      if (cur && x === cur.end + 1 && Math.floor(x / P) === Math.floor(cur.start / P) && sess[x % P] === sess[cur.end % P]) cur.end = x;
      else { cur = { start: x, end: x }; out.push(cur); }
    }
    return out.map(r => ({ d: Math.floor(r.start / P), p: r.start % P, len: r.end - r.start + 1 }));
  }

  // pair = (กลุ่ม, วิชา)
  const pairs = reqs.map(r => ({
    id: r.id, req: r, groupId: r.groupId, subjectId: r.subjectId,
    teachers: r.teachers.slice(), teacher: r.teachers.length ? r.teachers[0] : -1,
    blocks: [], combined: !!r.combined
  }));

  function startsFor(len) {
    const out = [];
    for (let d = 0; d < D; d++) for (let p = 0; p + len <= P; p++) {
      const s0 = sess[p];
      if (s0 < 0) continue;
      let ok = true;
      for (let k = 1; k < len; k++) if (sess[p + k] !== s0) { ok = false; break; }
      if (ok) out.push(d * P + p);
    }
    return out;
  }
  const startCache = {};
  const getStarts = (len) => startCache[len] || (startCache[len] = startsFor(len));

  function buildBlocks(splitSet) {
    const blocks = [];
    pairs.forEach(pr => { pr.blocks = []; });
    const mk = (len, members, rooms_, fixedStart, subjectId) => {
      const b = {
        id: blocks.length, len, members, rooms: rooms_, subjectId,
        // เรียนรวมในสถานที่โล่ง (เช่น สนาม) ใช้พร้อมกันหลายกลุ่มได้ นับเป็นกิจกรรมเดียว
        shared: !!(subjects[subjectId] && subjects[subjectId].combined) && rooms_.length > 0 && rooms_.every(ri => rooms[ri] && rooms[ri].open),
        groups: members.map(m => pairs[m].groupId),
        fixed: fixedStart !== null, starts: fixedStart !== null ? [fixedStart] : getStarts(len),
        allStarts: fixedStart !== null ? [fixedStart] : getStarts(len),
        coreStarts: fixedStart !== null ? [fixedStart] : getStarts(len).filter(x => { for (let k = 0; k < len; k++) if (late[(x + k) % P]) return false; return true; }),
        unassignCount: 0
      };
      blocks.push(b);
      members.forEach(m => pairs[m].blocks.push(b.id));
      return b;
    };
    // วิชาเรียนรวม: 1 บล็อกต่อวิชา (ทุกกลุ่ม)
    const combinedBySub = {};
    pairs.forEach(pr => {
      if (!pr.teachers.length || !pr.req.rooms.length || !pr.req.periods) return; // ข้อมูลไม่พร้อม -> จัดไม่ได้
      if (pr.combined) { (combinedBySub[pr.subjectId] = combinedBySub[pr.subjectId] || []).push(pr.id); return; }
      if (pr.req.fixedSlots && pr.req.fixedSlots.length) {
        runsOf(pr.req.fixedSlots).forEach(r => mk(r.len, [pr.id], pr.req.rooms, r.d * P + r.p, pr.subjectId));
        return;
      }
      let parts = chunks(pr.req.periods, maxLen);
      const extra = splitSet[pr.id] || 0;
      for (let i = 0; i < extra; i++) {
        // แยกบล็อกที่ยาวที่สุดออกเป็นสองส่วน
        parts.sort((a, b) => b - a);
        if (parts[0] <= 1) break;
        const a = Math.ceil(parts[0] / 2);
        parts.splice(0, 1, a, parts[0] - a);
      }
      parts.forEach(len => mk(len, [pr.id], pr.req.rooms, null, pr.subjectId));
    });
    Object.keys(combinedBySub).forEach(sid => {
      const members = combinedBySub[sid];
      const pr0 = pairs[members[0]];
      const sub = subjects[sid];
      if (pr0.req.fixedSlots && pr0.req.fixedSlots.length) {
        runsOf(pr0.req.fixedSlots).forEach(r => mk(r.len, members, sub.rooms, r.d * P + r.p, +sid));
      } else {
        chunks(pr0.req.periods, maxLen).forEach(len => mk(len, members, sub.rooms, null, +sid));
      }
    });
    return blocks;
  }

  /* ---------- สถานะ ---------- */
  const gOcc = new Int32Array(G * S), tOcc = new Int32Array(T * S), rOcc = new Int32Array(R * S);
  // วิชาเรียนรวม (เช่น ลูกเสือ) ใช้สถานที่เดียวกันพร้อมกันได้ นับเป็นกิจกรรมเดียว จึงนับแยกจากการใช้ห้องแบบผูกขาด
  const rShare = new Int32Array(R * S);
  const tUnav = new Uint8Array(T * S), rUnav = new Uint8Array(R * S);
  teachers.forEach((t, i) => t.unavail.forEach(s => { tUnav[i * S + s] = 1; }));
  rooms.forEach((r, i) => r.unavail.forEach(s => { rUnav[i * S + s] = 1; }));
  const daily = teachers.map(t => !!t.daily);

  let blocks = [];
  let bStart, bRoom; // start slot (-1 = ยังไม่วาง)
  let strict = { late: false, unav: false };
  function unavOk(tl, s, len) {
    if (!strict.unav) return true;
    for (const t of tl) for (let k = 0; k < len; k++) if (tUnav[t * S + s + k]) return false;
    return true;
  }

  function teacherList(b) {
    const out = [];
    for (const m of b.members) { const t = pairs[m].teacher; if (t >= 0 && out.indexOf(t) < 0) out.push(t); }
    return out;
  }
  function place(b, s, room) {
    bStart[b.id] = s; bRoom[b.id] = room;
    const tl = teacherList(b);
    for (let k = 0; k < b.len; k++) {
      const x = s + k;
      for (const g of b.groups) gOcc[g * S + x] = b.id;
      for (const t of tl) tOcc[t * S + x] = b.id;
      if (b.shared) rShare[room * S + x]++; else rOcc[room * S + x] = b.id;
    }
  }
  function unplace(b) {
    const s = bStart[b.id];
    if (s < 0) return;
    const room = bRoom[b.id];
    const tl = teacherList(b);
    for (let k = 0; k < b.len; k++) {
      const x = s + k;
      for (const g of b.groups) if (gOcc[g * S + x] === b.id) gOcc[g * S + x] = -1;
      for (const t of tl) if (tOcc[t * S + x] === b.id) tOcc[t * S + x] = -1;
      if (b.shared) { if (rShare[room * S + x] > 0) rShare[room * S + x]--; }
      else if (rOcc[room * S + x] === b.id) rOcc[room * S + x] = -1;
    }
    bStart[b.id] = -1; bRoom[b.id] = -1;
  }
  function roomFree(room, s, len, self, shared) {
    for (let k = 0; k < len; k++) {
      const x = room * S + s + k;
      if (rUnav[x]) return false;
      const o = rOcc[x];
      if (o >= 0 && o !== self) return false;
      if (!shared && rShare[x] > 0) return false;
    }
    return true;
  }
  function roomStaticOk(room, s, len) {
    for (let k = 0; k < len; k++) if (rUnav[room * S + s + k]) return false;
    return true;
  }
  function gtFree(b, s, tl, self1, self2) {
    for (let k = 0; k < b.len; k++) {
      const x = s + k;
      for (const g of b.groups) { const o = gOcc[g * S + x]; if (o >= 0 && o !== self1 && o !== self2) return false; }
      for (const t of tl) { const o = tOcc[t * S + x]; if (o >= 0 && o !== self1 && o !== self2) return false; }
    }
    return true;
  }

  /* ---------- ต้นทุน ---------- */
  const gdCost = new Float64Array(G * D), tdCost = new Float64Array(T * D);
  let prCost = new Float64Array(pairs.length);
  const gdViol = new Float64Array(G * D), tdViol = new Float64Array(T * D);
  let prViol = new Float64Array(pairs.length);

  function calcGroupDay(g, d) {
    const base = g * S + d * P;
    let first = -1, last = -1, lateN = 0, cnt = 0;
    for (let p = 0; p < P; p++) if (gOcc[base + p] >= 0) { cnt++; if (first < 0) first = p; last = p; if (late[p]) lateN++; }
    let v = 0, q = 0;
    if (cnt > 0 && cnt < 3) q += (3 - cnt) * WEIGHT.HOLE; // เลี่ยงวันที่มีเรียนน้อยเกินไป (คุณภาพ)
    if (gOcc[base + firstIdx] < 0) v += WEIGHT.FIRST;
    v += lateN * WEIGHT.LATE;
    if (first >= 0) {
      let run = 0;
      for (let p = first; p <= last; p++) {
        if (gOcc[base + p] < 0) { run++; if (!periods[p].isLunch) q += WEIGHT.HOLE; }
        else { if (run > 2) v += WEIGHT.GAP; run = 0; }
      }
    }
    gdViol[g * D + d] = v;
    return v + q;
  }
  function calcTeacherDay(t, d) {
    const base = t * S + d * P;
    let n = 0, un = 0;
    for (let p = 0; p < P; p++) if (tOcc[base + p] >= 0) { n++; if (tUnav[base + p]) un++; }
    let v = un * WEIGHT.UNAV;
    if (daily[t] && n === 0) v += WEIGHT.DAILY;
    tdViol[t * D + d] = v;
    return v + (n > 6 ? (n - 6) * WEIGHT.TLOAD : 0);
  }
  function calcPair(pi) {
    const pr = pairs[pi];
    let unplaced = 0;
    const segs = [];
    for (const bid of pr.blocks) {
      const s = bStart[bid];
      if (s < 0) { unplaced += blocks[bid].len; continue; }
      segs.push([s, blocks[bid].len, bRoom[bid]]);
    }
    segs.sort((a, b) => a[0] - b[0]);
    let nSeg = 0, roomChg = 0;
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) {
        const prev = segs[i - 1], cur = segs[i];
        const end = prev[0] + prev[1];
        if (end === cur[0] && Math.floor(prev[0] / P) === Math.floor(cur[0] / P) && sess[prev[0] % P] === sess[cur[0] % P]) {
          if (prev[2] !== cur[2]) roomChg++;
          continue;
        }
      }
      nSeg++;
    }
    const v = Math.max(0, nSeg - 1) * WEIGHT.SPLIT + roomChg * WEIGHT.ROOMCHG + unplaced * WEIGHT.UNPLACED;
    prViol[pi] = v;
    return v;
  }
  function fullCost() {
    let c = 0;
    for (let g = 0; g < G; g++) for (let d = 0; d < D; d++) { gdCost[g * D + d] = calcGroupDay(g, d); c += gdCost[g * D + d]; }
    for (let t = 0; t < T; t++) for (let d = 0; d < D; d++) { tdCost[t * D + d] = calcTeacherDay(t, d); c += tdCost[t * D + d]; }
    for (let i = 0; i < pairs.length; i++) { prCost[i] = calcPair(i); c += prCost[i]; }
    return c;
  }
  function totalViol() {
    let v = 0;
    for (let i = 0; i < gdViol.length; i++) v += gdViol[i];
    for (let i = 0; i < tdViol.length; i++) v += tdViol[i];
    for (let i = 0; i < prViol.length; i++) v += prViol[i];
    return v;
  }

  // ชุดคีย์ที่ได้รับผลกระทบ (สำหรับคำนวณต้นทุนแบบเฉพาะส่วน)
  let stamp = 1;
  const gdMark = new Int32Array(G * D), tdMark = new Int32Array(T * D), prMark = new Int32Array(pairs.length);
  let affG = [], affT = [], affP = [];
  function beginAff() { stamp++; affG = []; affT = []; affP = []; }
  function addAffBlock(b, s, extraTeachers) {
    if (s < 0) { b.members.forEach(m => { if (prMark[m] !== stamp) { prMark[m] = stamp; affP.push(m); } }); return; }
    const d = Math.floor(s / P);
    for (const g of b.groups) { const k = g * D + d; if (gdMark[k] !== stamp) { gdMark[k] = stamp; affG.push(k); } }
    const tl = extraTeachers || teacherList(b);
    for (const t of tl) { const k = t * D + d; if (tdMark[k] !== stamp) { tdMark[k] = stamp; affT.push(k); } }
    for (const m of b.members) if (prMark[m] !== stamp) { prMark[m] = stamp; affP.push(m); }
  }
  function addAffTeacherDay(t, d) { const k = t * D + d; if (tdMark[k] !== stamp) { tdMark[k] = stamp; affT.push(k); } }
  function affSum() {
    let c = 0;
    for (const k of affG) c += gdCost[k];
    for (const k of affT) c += tdCost[k];
    for (const k of affP) c += prCost[k];
    return c;
  }
  let saveG = [], saveT = [], saveP = [];
  function snapshotAff() {
    saveG = affG.map(k => [gdCost[k], gdViol[k]]);
    saveT = affT.map(k => [tdCost[k], tdViol[k]]);
    saveP = affP.map(k => [prCost[k], prViol[k]]);
  }
  function recomputeAff() {
    let c = 0;
    for (const k of affG) { gdCost[k] = calcGroupDay(Math.floor(k / D), k % D); c += gdCost[k]; }
    for (const k of affT) { tdCost[k] = calcTeacherDay(Math.floor(k / D), k % D); c += tdCost[k]; }
    for (const k of affP) { prCost[k] = calcPair(k); c += prCost[k]; }
    return c;
  }
  function restoreAff() {
    affG.forEach((k, i) => { gdCost[k] = saveG[i][0]; gdViol[k] = saveG[i][1]; });
    affT.forEach((k, i) => { tdCost[k] = saveT[i][0]; tdViol[k] = saveT[i][1]; });
    affP.forEach((k, i) => { prCost[k] = saveP[i][0]; prViol[k] = saveP[i][1]; });
  }

  // ความหนาแน่นการใช้เวลาของทุกกลุ่ม (ใช้แสดงภาพความคืบหน้า)
  function heat() {
    const out = new Array(S);
    for (let s = 0; s < S; s++) {
      let n = 0;
      for (let g = 0; g < G; g++) if (gOcc[g * S + s] >= 0) n++;
      out[s] = G ? Math.round((n / G) * 100) / 100 : 0;
    }
    return out;
  }

  /* ---------- ขั้นที่ 1: IFS ---------- */
  function difficulty(b) {
    let d = 0;
    if (b.fixed) d += 1e7;
    if (b.members.length > 1) d += 1e6;
    d += b.len * 1000;
    d -= b.starts.length * 2;
    d -= b.rooms.length * 20;
    const pr = pairs[b.members[0]];
    d -= pr.teachers.length * 50;
    const tl = teacherList(b);
    tl.forEach(t => { d += teachers[t].unavail.length * 3; });
    return d + b.unassignCount * 400;
  }

  function ifs(deadline) {
    const unassigned = new Set();
    blocks.forEach(b => { if (bStart[b.id] < 0) unassigned.add(b.id); });
    const impossible = new Set();
    let iter = 0;
    const maxIter = 4000 + blocks.length * 400;
    let lastReport = now();
    let bestUn = unassigned.size;
    while (unassigned.size > impossible.size && iter < maxIter && now() < deadline) {
      iter++;
      // เลือกบล็อกที่ยากที่สุด
      let pick = -1, best = -Infinity;
      unassigned.forEach(id => {
        if (impossible.has(id)) return;
        const sc = difficulty(blocks[id]) + rng() * 300;
        if (sc > best) { best = sc; pick = id; }
      });
      if (pick < 0) break;
      const b = blocks[pick];
      const pr0 = pairs[b.members[0]];
      // ตัวเลือกครู (เฉพาะบล็อกเดี่ยว)
      let teacherOpts = [pr0.teacher];
      if (b.members.length === 1 && pr0.teachers.length > 1) {
        const othersPlaced = pr0.blocks.some(id => id !== b.id && bStart[id] >= 0);
        if (!othersPlaced) teacherOpts = pr0.teachers;
      }
      let bestCand = null, bestScore = Infinity;
      for (const s of b.starts) {
        for (const t of teacherOpts) {
          const oldT = pr0.teacher;
          if (b.members.length === 1) pr0.teacher = t;
          const tl = teacherList(b);
          if (!b.fixed && !unavOk(tl, s, b.len)) { pr0.teacher = oldT; continue; }
          // ความขัดแย้งด้านกลุ่ม/ครู
          const conf = new Set();
          let fixedHit = false;
          for (let k = 0; k < b.len && !fixedHit; k++) {
            const x = s + k;
            for (const g of b.groups) { const o = gOcc[g * S + x]; if (o >= 0) { if (blocks[o].fixed) fixedHit = true; conf.add(o); } }
            for (const tt of tl) { const o = tOcc[tt * S + x]; if (o >= 0) { if (blocks[o].fixed) fixedHit = true; conf.add(o); } }
          }
          if (fixedHit) { pr0.teacher = oldT; continue; }
          // ห้อง
          let roomPick = -1, roomConf = null;
          const order = b.rooms.slice();
          for (let i = order.length - 1; i > 0; i--) { const j = rint(i + 1); const tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
          for (const r of order) {
            if (!roomStaticOk(r, s, b.len)) continue;
            const rc = new Set(); let rf = false;
            for (let k = 0; k < b.len; k++) {
              const x = r * S + s + k;
              if (!b.shared && rShare[x] > 0) { rf = true; break; }   // ชนกับกิจกรรมเรียนรวมที่ย้ายไม่ได้
              const o = rOcc[x];
              if (o >= 0 && !conf.has(o)) { if (blocks[o].fixed) rf = true; rc.add(o); }
            }
            if (rf) continue;
            if (!rc.size) { roomPick = r; roomConf = rc; break; }
            if (!roomConf || rc.size < roomConf.size) { roomPick = r; roomConf = rc; }
          }
          if (roomPick < 0) { pr0.teacher = oldT; continue; }
          const nConf = conf.size + roomConf.size;
          let score = nConf * 10000 + rng() * 30;
          if (nConf === 0) {
            beginAff(); addAffBlock(b, s, tl);
            const before = affSum();
            snapshotAff();
            place(b, s, roomPick);
            const after = recomputeAff();
            unplace(b);
            restoreAff();
            score += after - before;
          } else {
            // ลงโทษการถอนบล็อกที่ถูกถอนบ่อย
            conf.forEach(o => { score += blocks[o].unassignCount * 50; });
            roomConf.forEach(o => { score += blocks[o].unassignCount * 50; });
          }
          if (score < bestScore) { bestScore = score; bestCand = { s, t, room: roomPick, conf: Array.from(conf).concat(Array.from(roomConf)) }; }
          pr0.teacher = oldT;
        }
      }
      if (!bestCand) { impossible.add(pick); continue; }
      for (const o of bestCand.conf) {
        const ob = blocks[o];
        beginAff(); addAffBlock(ob, bStart[o]);
        unplace(ob);
        recomputeAff();
        ob.unassignCount++;
        unassigned.add(o);
      }
      if (b.members.length === 1) pr0.teacher = bestCand.t;
      beginAff(); addAffBlock(b, bestCand.s);
      place(b, bestCand.s, bestCand.room);
      recomputeAff();
      unassigned.delete(pick);
      if (unassigned.size < bestUn) bestUn = unassigned.size;
      if (now() - lastReport > 120) {
        lastReport = now();
        report({ phase: 'ifs', placed: blocks.length - unassigned.size, total: blocks.length, iter, elapsed: now() - t0, heat: heat() });
      }
    }
    return Array.from(unassigned);
  }

  /* ---------- ขั้นที่ 2: Simulated Annealing ---------- */
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function pickFreeRoom(b, s, self1, self2) {
    const start = rint(b.rooms.length);
    for (let i = 0; i < b.rooms.length; i++) {
      const r = b.rooms[(start + i) % b.rooms.length];
      let ok = true;
      for (let k = 0; k < b.len; k++) {
        const x = r * S + s + k;
        if (rUnav[x]) { ok = false; break; }
        if (!b.shared && rShare[x] > 0) { ok = false; break; }
        const o = rOcc[x];
        if (o >= 0 && o !== self1 && o !== self2) { ok = false; break; }
      }
      if (ok) return r;
    }
    return -1;
  }

  let curCost = 0;
  const movable = () => blocks.filter(b => !b.fixed);

  // ย้ายบล็อก (หรือสลับกับบล็อกที่ชน)
  function tryRelocate(b, temp, forced) {
    const oldS = bStart[b.id], oldR = bRoom[b.id];
    const s = forced === undefined ? b.starts[rint(b.starts.length)] : forced;
    if ((oldS >= 0 && s === oldS) || b.starts.indexOf(s) < 0) return false;
    const tl = teacherList(b);
    if (!unavOk(tl, s, b.len)) return false;
    // หาบล็อกที่ชน
    const conf = new Set();
    for (let k = 0; k < b.len; k++) {
      const x = s + k;
      for (const g of b.groups) { const o = gOcc[g * S + x]; if (o >= 0 && o !== b.id) conf.add(o); }
      for (const t of tl) { const o = tOcc[t * S + x]; if (o >= 0 && o !== b.id) conf.add(o); }
    }
    if (conf.size === 0) {
      const room = pickFreeRoom(b, s, b.id, -1);
      if (room < 0) return false;
      beginAff(); addAffBlock(b, oldS); addAffBlock(b, s);
      const before = affSum(); snapshotAff();
      unplace(b); place(b, s, room);
      const after = recomputeAff();
      const delta = after - before;
      if (delta <= 0 || rng() < Math.exp(-delta / temp)) { curCost += delta; return true; }
      unplace(b); if (oldS >= 0) place(b, oldS, oldR); restoreAff();
      return false;
    }
    // สลับ: ต้องชนกับบล็อกเดียว ยาวเท่ากัน และไม่ตายตัว
    if (conf.size !== 1 || oldS < 0) return false;
    const c = blocks[Array.from(conf)[0]];
    if (c.fixed || c.len !== b.len) return false;
    const cS = bStart[c.id], cR = bRoom[c.id];
    if (cS !== s) return false; // ต้องเริ่มตรงกันเพื่อสลับได้พอดี
    if (c.starts.indexOf(oldS) < 0) return false;
    const ctl = teacherList(c);
    if (!unavOk(ctl, oldS, c.len)) return false;
    // ตรวจว่าวางสลับได้
    unplace(b); unplace(c);
    const okB = gtFree(b, s, tl, -1, -1);
    const okC = okB && gtFree(c, oldS, ctl, -1, -1);
    let rb = -1, rc = -1;
    if (okC) {
      // บล็อก b ไปตำแหน่ง c ก่อน แล้วค่อยหาห้องให้ c
      rb = roomFree(cR, s, b.len, -1, b.shared) && b.rooms.indexOf(cR) >= 0 ? cR : pickFreeRoom(b, s, -1, -1);
      if (rb >= 0) {
        place(b, s, rb);
        rc = roomFree(oldR, oldS, c.len, -1, c.shared) && c.rooms.indexOf(oldR) >= 0 ? oldR : pickFreeRoom(c, oldS, -1, -1);
        unplace(b);
      }
    }
    if (!okC || rb < 0 || rc < 0) { place(b, oldS, oldR); place(c, cS, cR); return false; }
    // คำนวณต้นทุน (ต้องวางกลับก่อนเพื่อเก็บค่าเดิม)
    place(b, oldS, oldR); place(c, cS, cR);
    beginAff(); addAffBlock(b, oldS); addAffBlock(b, s); addAffBlock(c, cS); addAffBlock(c, oldS);
    const before = affSum(); snapshotAff();
    unplace(b); unplace(c); place(b, s, rb); place(c, oldS, rc);
    const after = recomputeAff();
    const delta = after - before;
    if (delta <= 0 || rng() < Math.exp(-delta / temp)) { curCost += delta; return true; }
    unplace(b); unplace(c); place(b, oldS, oldR); place(c, cS, cR); restoreAff();
    return false;
  }

  // ย้ายแบบดันออก (ejection): ย้าย b ไปตำแหน่งใหม่ แล้วหาที่ใหม่ให้บล็อกที่ถูกดันออก
  function tryEject(b, temp, forced) {
    const oldS = bStart[b.id], oldR = bRoom[b.id];
    if (oldS < 0) return false;
    const s = forced === undefined ? b.starts[rint(b.starts.length)] : forced;
    if (s === oldS || b.starts.indexOf(s) < 0) return false;
    const tl = teacherList(b);
    if (!unavOk(tl, s, b.len)) return false;
    const room = b.rooms[rint(b.rooms.length)];
    if (!roomStaticOk(room, s, b.len)) return false;
    const conf = new Set();
    for (let k = 0; k < b.len; k++) {
      const x = s + k;
      for (const g of b.groups) { const o = gOcc[g * S + x]; if (o >= 0 && o !== b.id) conf.add(o); }
      for (const t of tl) { const o = tOcc[t * S + x]; if (o >= 0 && o !== b.id) conf.add(o); }
      if (!b.shared && rShare[room * S + x] > 0) return false;
      const o = rOcc[room * S + x]; if (o >= 0 && o !== b.id) conf.add(o);
    }
    if (!conf.size || conf.size > 3) return false;
    const ej = Array.from(conf).map(id => blocks[id]);
    if (ej.some(e => e.fixed)) return false;
    const orig = [[b, oldS, oldR]].concat(ej.map(e => [e, bStart[e.id], bRoom[e.id]]));
    beginAff();
    orig.forEach(([x, xs]) => addAffBlock(x, xs));
    orig.forEach(([x]) => unplace(x));
    place(b, s, room);
    const moved = [[b, s, room]];
    let ok = true;
    for (const e of ej) {
      const etl = teacherList(e);
      const st = shuffled(e.starts);
      let done = false;
      for (let i = 0; i < st.length && i < 60; i++) {
        const es = st[i];
        if (!gtFree(e, es, etl, -1, -1) || !unavOk(etl, es, e.len)) continue;
        const er = pickFreeRoom(e, es, -1, -1);
        if (er < 0) continue;
        place(e, es, er); moved.push([e, es, er]); done = true; break;
      }
      if (!done) { ok = false; break; }
    }
    if (!ok) {
      moved.forEach(([x]) => unplace(x));
      orig.forEach(([x, xs, xr]) => place(x, xs, xr));
      return false;
    }
    moved.forEach(([x, xs]) => addAffBlock(x, xs));
    const before = affSum(); snapshotAff();
    const after = recomputeAff();
    const delta = after - before;
    if (delta <= 0 || rng() < Math.exp(-delta / temp)) { curCost += delta; return true; }
    moved.forEach(([x]) => unplace(x));
    orig.forEach(([x, xs, xr]) => place(x, xs, xr));
    restoreAff();
    return false;
  }

  /* ---------- การย้ายแบบเจาะจงจุดที่ยังละเมิด ---------- */

  // ครูที่ต้องสอนทุกวัน แต่ยังว่างบางวัน: ดึงบล็อกของครูคนนั้นมาลงวันที่ขาด
  function tryRepairDaily(temp) {
    const miss = [];
    for (let t = 0; t < T; t++) {
      if (!daily[t]) continue;
      for (let d = 0; d < D; d++) if (tdViol[t * D + d] >= WEIGHT.DAILY) miss.push(t * D + d);
    }
    if (!miss.length) return false;
    const k = miss[rint(miss.length)];
    const t = Math.floor(k / D), d = k % D;
    const owned = [];
    for (const b of blocks) {
      if (b.fixed || bStart[b.id] < 0) continue;
      if (teacherList(b).indexOf(t) >= 0) owned.push(b);
    }
    if (!owned.length) return false;
    const b = owned[rint(owned.length)];
    const slots = b.starts.filter(x => Math.floor(x / P) === d);
    if (!slots.length) return false;
    const s = slots[rint(slots.length)];
    return tryRelocate(b, temp, s) || tryEject(b, temp, s);
  }

  // กลุ่มเรียนที่ยังไม่มีเรียนคาบแรกของวัน: ดึงบล็อกของกลุ่มนั้นมาลงคาบแรก
  function tryRepairFirst(temp) {
    const miss = [];
    for (let g = 0; g < G; g++) for (let d = 0; d < D; d++) {
      if (gOcc[g * S + d * P + firstIdx] < 0) miss.push(g * D + d);
    }
    if (!miss.length) return false;
    const k = miss[rint(miss.length)];
    const g = Math.floor(k / D), d = k % D;
    const owned = [];
    for (const b of blocks) {
      if (b.fixed || bStart[b.id] < 0) continue;
      if (b.groups.indexOf(g) >= 0) owned.push(b);
    }
    if (!owned.length) return false;
    const b = owned[rint(owned.length)];
    const s = d * P + firstIdx;
    return tryRelocate(b, temp, s) || tryEject(b, temp, s);
  }

  // เปลี่ยนครูของวิชา (ทุกบล็อกของกลุ่มนั้น)
  function tryTeacherChange(pi, temp) {
    const pr = pairs[pi];
    if (pr.combined || pr.teachers.length < 2) return false;
    const oldT = pr.teacher;
    const cand = pr.teachers.filter(t => t !== oldT);
    const nt = cand[rint(cand.length)];
    const bl = pr.blocks.map(id => blocks[id]);
    // ตรวจว่าครูใหม่ว่าง
    for (const b of bl) {
      const s = bStart[b.id];
      if (s < 0) continue;
      for (let k = 0; k < b.len; k++) if (tOcc[nt * S + s + k] >= 0) return false;
      if (!unavOk([nt], s, b.len)) return false;
    }
    beginAff();
    for (const b of bl) {
      const s = bStart[b.id];
      if (s < 0) continue;
      addAffBlock(b, s);
      addAffTeacherDay(nt, Math.floor(s / P));
    }
    if (pr.blocks.length && !affP.includes(pi)) { prMark[pi] = stamp; affP.push(pi); }
    const before = affSum(); snapshotAff();
    const placedB = bl.filter(b => bStart[b.id] >= 0).map(b => [b, bStart[b.id], bRoom[b.id]]);
    placedB.forEach(([b]) => unplace(b));
    pr.teacher = nt;
    placedB.forEach(([b, s, r]) => place(b, s, r));
    const after = recomputeAff();
    const delta = after - before;
    if (delta <= 0 || rng() < Math.exp(-delta / temp)) { curCost += delta; return true; }
    placedB.forEach(([b]) => unplace(b));
    pr.teacher = oldT;
    placedB.forEach(([b, s, r]) => place(b, s, r));
    restoreAff();
    return false;
  }

  // เปลี่ยนห้อง (ช่วยให้ห้องต่อเนื่องเดียวกัน)
  function tryRoomChange(b, temp) {
    const s = bStart[b.id];
    if (s < 0 || b.rooms.length < 2) return false;
    const oldR = bRoom[b.id];
    const r = b.rooms[rint(b.rooms.length)];
    if (r === oldR || !roomFree(r, s, b.len, b.id, b.shared)) return false;
    beginAff(); addAffBlock(b, s);
    const before = affSum(); snapshotAff();
    unplace(b); place(b, s, r);
    const after = recomputeAff();
    const delta = after - before;
    if (delta <= 0 || rng() < Math.exp(-delta / temp)) { curCost += delta; return true; }
    unplace(b); place(b, s, oldR); restoreAff();
    return false;
  }

  // พยายามวางบล็อกที่ยังไม่ได้วาง
  function tryInsert(b) {
    const starts = shuffled(b.starts);
    const tl = teacherList(b);
    for (const s of starts) {
      if (!gtFree(b, s, tl, -1, -1) || !unavOk(tl, s, b.len)) continue;
      const room = pickFreeRoom(b, s, -1, -1);
      if (room < 0) continue;
      beginAff(); addAffBlock(b, s);
      const before = affSum(); snapshotAff();
      place(b, s, room);
      const after = recomputeAff();
      curCost += after - before;
      return true;
    }
    return false;
  }

  /* ---------- วนรอบหลัก ---------- */
  let best = null;
  let iterations = 0;
  const deadline = t0 + timeLimit;
  let splitSet = {};
  let attempt = 0;
  let lastReport = now();

  function snapshotBest(cost, viol) {
    best = {
      cost, viol,
      blocks: blocks.map(b => ({ len: b.len, members: b.members.slice(), subjectId: b.subjectId })),
      start: Array.from(bStart), room: Array.from(bRoom),
      teacher: pairs.map(p => p.teacher)
    };
  }

  // ลำดับความเข้มงวด: 1) ห้ามเกินเวลาเลิก + ห้ามช่วงครูไม่สะดวก 2) ห้ามเกินเวลาเลิก 3) ผ่อนทั้งหมด
  const TIERS = [{ late: true, unav: true }, { late: true, unav: false }, { late: false, unav: false }];
  let tier = 0;
  while (now() < deadline) {
    attempt++;
    strict = TIERS[tier];
    blocks = buildBlocks(tier === TIERS.length - 1 ? splitSet : {});
    blocks.forEach(b => { if (!b.fixed) b.starts = strict.late && b.coreStarts.length ? b.coreStarts : b.allStarts; });
    bStart = new Int32Array(blocks.length).fill(-1);
    bRoom = new Int32Array(blocks.length).fill(-1);
    gOcc.fill(-1); tOcc.fill(-1); rOcc.fill(-1); rShare.fill(0);
    // สุ่มครูเริ่มต้นแบบกระจายภาระ
    const load = new Array(T).fill(0);
    pairs.forEach(pr => { if (pr.teachers.length === 1) load[pr.teachers[0]] += pr.req.periods; });
    shuffled(pairs.map(p => p.id)).forEach(pi => {
      const pr = pairs[pi];
      if (pr.teachers.length > 1) {
        let bt = pr.teachers[0], bl = Infinity;
        for (const t of pr.teachers) { const l = load[t] + rng() * 2; if (l < bl) { bl = l; bt = t; } }
        pr.teacher = bt; load[bt] += pr.req.periods;
      }
    });
    curCost = fullCost();
    const share = tier === 0 ? 0.25 : tier === 1 ? 0.2 : 0.35;
    const ifsDeadline = Math.min(deadline, now() + Math.max(800, timeLimit * share));
    const left = ifs(ifsDeadline);
    curCost = fullCost();
    report({ phase: 'ifs-done', placed: blocks.length - left.length, total: blocks.length, attempt, tier: tier + 1, elapsed: now() - t0, heat: heat() });
    if (!best || curCost < best.cost) snapshotBest(curCost, totalViol());

    if (left.length && tier < TIERS.length - 1 && now() < deadline - 800) { tier++; continue; }
    if (left.length && attempt < TIERS.length + 3 && now() < deadline - 1000) {
      // แยกบล็อกที่วางไม่ได้ให้เล็กลง แล้วเริ่มใหม่
      let changed = false;
      left.forEach(id => {
        const b = blocks[id];
        if (b.fixed || b.len <= 1 || b.members.length > 1) return;
        const pi = b.members[0];
        splitSet[pi] = (splitSet[pi] || 0) + 1; changed = true;
      });
      if (changed) continue;
    }

    // SA
    const mv = movable();
    const unplacedList = () => blocks.filter(b => bStart[b.id] < 0 && !b.dead);
    let localBest = curCost;
    if (!best || curCost < best.cost) snapshotBest(curCost, totalViol());
    let temp = 60;
    const T_END = 0.3;
    let sinceImprove = 0;
    let roundIter = 0;
    const roundLen = Math.max(20000, blocks.length * 600);
    while (now() < deadline) {
      iterations++; roundIter++;
      const frac = (roundIter % roundLen) / roundLen;
      temp = 60 * Math.pow(T_END / 60, frac); // อุณหภูมิลดลงเป็นรอบ แล้วอุ่นใหม่ (reheat)
      const r = rng();
      if (r < 0.03) {
        const ul = unplacedList();
        if (ul.length) { const b = ul[rint(ul.length)]; if (!tryInsert(b)) b.tries = (b.tries || 0) + 1; }
      } else if (r < 0.15) {
        tryRepairDaily(temp);
      } else if (r < 0.27) {
        tryRepairFirst(temp);
      } else if (r < 0.62) {
        if (mv.length) { const b = mv[rint(mv.length)]; if (bStart[b.id] >= 0) tryRelocate(b, temp); }
      } else if (r < 0.75) {
        if (mv.length) tryEject(mv[rint(mv.length)], temp);
      } else if (r < 0.88) {
        tryTeacherChange(rint(pairs.length), temp);
      } else {
        if (mv.length) tryRoomChange(mv[rint(mv.length)], temp);
        else if (blocks.length) tryRoomChange(blocks[rint(blocks.length)], temp);
      }
      if (curCost < localBest - 1e-9) {
        localBest = curCost; sinceImprove = 0;
        if (curCost < best.cost - 1e-9) snapshotBest(curCost, totalViol());
      } else sinceImprove++;

      if ((iterations & 1023) === 0) {
        const t = now();
        if (t - lastReport > 150) {
          lastReport = t;
          report({ phase: 'sa', elapsed: t - t0, iter: iterations, cost: Math.round(curCost), best: Math.round(best.cost), bestViol: Math.round(best.viol), limit: timeLimit, placed: blocks.length - blocks.filter(b => bStart[b.id] < 0).length, total: blocks.length, heat: heat() });
        }
        // หยุดก่อนเวลาเมื่อไม่มีการละเมิดและคุณภาพนิ่งแล้ว
        if (best.viol === 0 && sinceImprove > Math.max(40000, blocks.length * 500) && iterations > 1000000) break; // ใช้จำนวนรอบแทนเวลา ให้ seed เดิมได้ผลเดิมทุกเครื่อง
        if (best.viol === 0 && t - t0 > Math.min(timeLimit, 8000)) break;
      }
    }
    break;
  }

  return { best, iterations, elapsed: now() - t0, attempts: attempt, seed };
}

function toEntries(model, best) {
  const P = model.P;
  const entries = [];
  best.blocks.forEach((b, i) => {
    const s = best.start[i];
    if (s < 0) return;
    entries.push({
      subjectId: b.subjectId,
      day: Math.floor(s / P), start: s % P, len: b.len,
      roomId: best.room[i],
      members: b.members.map(m => ({ groupId: model.reqs[m].groupId, teacherId: best.teacher[m], reqId: m }))
    });
  });
  entries.sort((a, b) => a.day - b.day || a.start - b.start);
  return entries;
}

if (typeof self !== 'undefined' && typeof importScripts === 'function') {
  self.onmessage = (e) => {
    const { type, model, options } = e.data || {};
    if (type !== 'start') return;
    try {
      const out = solve(model, options || {}, (p) => self.postMessage({ type: 'progress', data: p }));
      if (!out.best) throw new Error('ไม่สามารถสร้างตารางได้ภายในเวลาที่กำหนด');
      const entries = toEntries(model, out.best);
      const evaluation = TTConstraints.evaluate(model, entries);
      self.postMessage({ type: 'done', data: { entries, evaluation, stats: { elapsed: out.elapsed, iterations: out.iterations, attempts: out.attempts, seed: out.seed, cost: out.best.cost } } });
    } catch (err) {
      self.postMessage({ type: 'error', data: { message: err && err.message ? err.message : String(err) } });
    }
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { solve, toEntries };
