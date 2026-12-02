/* =========================================================================
 * app.js  ควบคุมหน้าเว็บทั้งหมด: นำเข้าข้อมูล / จัดตาราง / ผลลัพธ์
 * ========================================================================= */
(function () {
  'use strict';
  const { $, $$, esc, ICONS, toast, debounce, fmtClock, fmtSeconds, fmtNum, fmtDate, store, safeFileName } = window.U;
  const M = window.TTModel, P = window.TTParser, R = window.TTRender, X = window.TTExport;

  /* ======================= สถานะ ======================= */
  const state = {
    dataset: store('tt.dataset') || P.emptyDataset(),
    datasetName: store('tt.datasetName') || '',
    datasetId: store('tt.datasetId') || null,
    compiled: null,
    result: store('tt.result') || null,
    resultIndex: null,
    tab: 'teachers',
    view: 'teacher',
    entity: 'all',
    running: false,
    worker: null,
    files: []
  };
  const saveDataset = debounce(() => {
    store('tt.dataset', state.dataset);
    store('tt.datasetName', state.datasetName);
    store('tt.datasetId', state.datasetId);
  }, 300);
  function saveResult() {
    if (store('tt.result', state.result) === null && state.result) toast('ผลลัพธ์มีขนาดใหญ่ เก็บในเบราว์เซอร์ไม่ได้ (ยังส่งออกหรือบันทึกลงฐานข้อมูลได้)', 'info');
  }

  /* ======================= Router ======================= */
  function route() {
    const r = (location.hash.replace('#/', '') || 'import').split('?')[0];
    const page = ['import', 'schedule', 'results'].includes(r) ? r : 'import';
    $$('.page').forEach(p => { p.hidden = p.dataset.page !== page; });
    $$('.step').forEach(s => {
      s.classList.toggle('active', s.dataset.route === page);
      s.toggleAttribute('aria-current', s.dataset.route === page);
    });
    const hasData = state.compiled && !state.compiled.errors.length;
    $('.step[data-route="import"]').classList.toggle('done', !!hasData && page !== 'import');
    $('.step[data-route="schedule"]').classList.toggle('done', !!state.result && page !== 'schedule');
    if (page === 'schedule') renderSchedulePage();
    if (page === 'results') renderResults();
    window.scrollTo(0, 0);
  }

  /* ======================= Compile & Validation ======================= */
  function recompile() {
    state.compiled = M.compile(state.dataset);
    const term = state.compiled.model.settings.term || '-';
    $('#brandTerm').textContent = 'ภาคเรียนที่ ' + term;
    $('#footTerm').textContent = term;
    renderCounts();
    renderValidation($('#validation'), state.compiled);
    const ok = !state.compiled.errors.length;
    $('#toScheduleBtn').disabled = !ok;
  }

  function renderCounts() {
    const s = P.summarize(state.dataset);
    $$('#counts [data-count]').forEach(dd => { dd.textContent = s[dd.dataset.count]; });
    const total = s.teachers + s.groups + s.rooms + s.subjects;
    const badge = $('#sizeBadge');
    badge.hidden = !total;
    badge.textContent = 'ข้อมูลขนาด' + M.sizeLabel(state.dataset);
    $$('#dataTabs [data-tab]').forEach(b => {
      const k = b.dataset.tab;
      if (k === 'settings') return;
      const label = { teachers: 'ครูผู้สอน', groups: 'กลุ่มเรียน', rooms: 'ห้องเรียน', subjects: 'รายวิชา' }[k];
      b.innerHTML = `${label}<span class="tab-count">${s[k]}</span>`;
    });
  }

  function renderValidation(box, compiled) {
    const total = Object.values(P.summarize(state.dataset)).reduce((a, b) => a + b, 0);
    if (!total) { box.innerHTML = `<div class="msg info">${ICONS.info}<span>ยังไม่มีข้อมูล เลือกไฟล์ด้านซ้ายเพื่อเริ่มต้น</span></div>`; return; }
    const items = [];
    compiled.errors.forEach(e => items.push(`<div class="msg err">${ICONS.err}<span>${esc(e)}</span></div>`));
    compiled.warnings.forEach(w => items.push(`<div class="msg warn">${ICONS.warn}<span>${esc(w)}</span></div>`));
    if (!compiled.errors.length) {
      const m = compiled.model;
      const per = m.groups.map(g => g.totalPeriods);
      const minP = Math.min.apply(null, per), maxP = Math.max.apply(null, per);
      items.unshift(`<div class="msg ok">${ICONS.ok}<span>ข้อมูลพร้อมจัดตาราง ${m.groups.length} กลุ่มเรียน เรียน ${minP === maxP ? minP : minP + '-' + maxP} คาบต่อสัปดาห์ รวม ${m.reqs.length} รายการวิชา-กลุ่ม</span></div>`);
    }
    box.innerHTML = items.join('');
  }

  /* ======================= Import: files ======================= */
  const parserLibs = { xlsx: () => window.U.libs.xlsx(), pdf: () => window.U.libs.pdf() };

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const merge = $('#mergeMode').checked;
    const ds = merge ? JSON.parse(JSON.stringify(state.dataset)) : P.emptyDataset();
    if (!merge) state.files = [];
    const list = $('#fileList');
    for (const f of files) {
      const item = { name: f.name, size: f.size, ext: (f.name.split('.').pop() || '').toUpperCase(), state: 'busy', note: 'กำลังอ่าน...' };
      state.files.push(item);
      renderFileList();
      const before = P.summarize(ds);
      try {
        const info = await P.readFile(f, ds, parserLibs);
        const after = P.summarize(ds);
        const added = ['teachers', 'groups', 'rooms', 'subjects'].map(k => after[k] - before[k]);
        item.state = 'ok';
        item.note = `อ่านได้ ครู ${added[0]} กลุ่ม ${added[1]} ห้อง ${added[2]} วิชา ${added[3]}` + (info.pages ? ` (${info.pages} หน้า)` : '') + (info.sheets ? ` (${info.sheets} ชีต)` : '');
        if (!added.some(x => x > 0)) { item.state = 'bad'; item.note = 'ไม่พบข้อมูลที่รู้จักในไฟล์นี้ ตรวจสอบชื่อหัวคอลัมน์ (ดูคู่มือ)'; }
        if (info.text) item.text = info.text;
      } catch (e) {
        item.state = 'bad';
        item.note = 'อ่านไฟล์ไม่สำเร็จ: ' + (e && e.message ? e.message : e);
      }
      renderFileList();
    }
    state.dataset = ds;
    state.datasetId = null;
    if (!state.datasetName && files[0]) state.datasetName = files[0].name.replace(/\.[^.]+$/, '');
    $('#datasetName').value = state.datasetName;
    saveDataset();
    recompile();
    renderEditor();
    const okCount = state.files.filter(f => f.state === 'ok').length;
    if (okCount) toast(`นำเข้าข้อมูลจาก ${okCount} ไฟล์แล้ว`, 'ok');
    list.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function renderFileList() {
    $('#fileList').innerHTML = state.files.map((f, i) => `
      <li>
        <span class="file-type">${esc(f.ext)}</span>
        <span><span class="file-name">${esc(f.name)}</span><br><span class="file-meta">${esc(f.note)}</span></span>
        <span class="file-state ${f.state}">${f.state === 'ok' ? 'สำเร็จ' : f.state === 'bad' ? 'มีปัญหา' : 'กำลังอ่าน'}</span>
        ${f.text ? `<details class="raw-text"><summary>ดูข้อความที่อ่านได้จากไฟล์</summary><pre>${esc(f.text)}</pre></details>` : ''}
      </li>`).join('');
  }

  /* ======================= Import: editor ======================= */
  const COLS = {
    teachers: [['name', 'ชื่อครู'], ['department', 'แผนก'], ['subjects', 'วิชาที่สอน'], ['unavailable', 'เวลาไม่สะดวก']],
    groups: [['name', 'ชั้นเรียน / กลุ่มเรียน'], ['advisor', 'ครูที่ปรึกษา'], ['department', 'แผนก (ถ้ามี)'], ['level', 'ระดับชั้น (ถ้ามี)']],
    rooms: [['name', 'ชื่อห้อง'], ['type', 'ประเภท'], ['unavailable', 'ช่วงที่ใช้ไม่ได้']],
    subjects: [['code', 'รหัสวิชา'], ['name', 'ชื่อวิชา'], ['teachers', 'ครูที่สอนได้'], ['periods', 'จำนวนคาบ'], ['roomType', 'ห้องเรียน (ประเภท)'], ['fixedTime', 'เวลาเรียนที่กำหนด'], ['groups', 'กลุ่มเรียน (ว่าง = ทุกกลุ่ม)']]
  };
  const ADD_LABEL = { teachers: 'เพิ่มครู', groups: 'เพิ่มกลุ่มเรียน', rooms: 'เพิ่มห้อง', subjects: 'เพิ่มรายวิชา' };
  const onEdit = debounce(() => { saveDataset(); recompile(); }, 350);

  function renderEditor() {
    const box = $('#dataEditor');
    $$('#dataTabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
    if (state.tab === 'settings') { renderSettingsForm(box); return; }
    const key = state.tab;
    const rows = state.dataset[key] || [];
    const cols = COLS[key];
    let h = `<div class="table-wrap"><table class="edit-table"><thead><tr><th>#</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th><span class="sr-only">ลบ</span></th></tr></thead><tbody>`;
    if (!rows.length) h += `<tr><td colspan="${cols.length + 2}" class="empty-note">ยังไม่มีข้อมูลในหมวดนี้ นำเข้าไฟล์หรือกด ${ADD_LABEL[key]}</td></tr>`;
    rows.forEach((r, i) => {
      h += `<tr data-i="${i}"><td class="idx">${i + 1}</td>`;
      cols.forEach(([f, label]) => {
        const v = r[f] === undefined ? '' : r[f];
        h += `<td><input type="text" ${f === 'periods' ? 'class="num" inputmode="numeric"' : ''} data-f="${f}" value="${esc(v)}" aria-label="${esc(label)} แถว ${i + 1}"></td>`;
      });
      h += `<td class="del"><button type="button" data-del="${i}" aria-label="ลบแถว ${i + 1}">${ICONS.del}</button></td></tr>`;
    });
    h += `</tbody></table></div><div class="editor-foot"><button type="button" class="btn btn-secondary btn-sm" id="addRowBtn">${ADD_LABEL[key]}</button><span class="hint">${rows.length} รายการ</span></div>`;
    box.innerHTML = h;
  }

  function renderSettingsForm(box) {
    const st = Object.assign({}, M.DEFAULT_SETTINGS, state.dataset.settings || {});
    const daily = Array.isArray(st.dailyDepartments) ? st.dailyDepartments.join(', ') : '';
    const auto = M.defaultDailyDepartments(state.dataset.teachers || []).join(', ');
    const f = (k, label, type, val, extra) => `<label class="field"><span>${label}</span><input type="${type}" data-s="${k}" value="${esc(val)}" ${extra || ''}></label>`;
    box.innerHTML = `<div class="settings-form">
      ${f('term', 'ภาคเรียน', 'text', st.term)}
      ${f('days', 'จำนวนวันเรียน (5 = จันทร์-ศุกร์)', 'number', st.days, 'min="1" max="7"')}
      ${f('dayStart', 'เวลาเริ่มคาบที่ 1', 'time', String(st.dayStart).replace('.', ':'))}
      ${f('dayEnd', 'เวลาสิ้นสุดที่จัดได้', 'time', String(st.dayEnd).replace('.', ':'))}
      ${f('periodMinutes', 'ความยาวคาบ (นาที)', 'number', st.periodMinutes, 'min="15" step="5"')}
      ${f('lunchStart', 'พักเที่ยงเริ่ม', 'time', String(st.lunchStart).replace('.', ':'))}
      ${f('lunchEnd', 'พักเที่ยงสิ้นสุด', 'time', String(st.lunchEnd).replace('.', ':'))}
      ${f('softEnd', 'ไม่ควรเรียนเกินเวลา', 'time', String(st.softEnd).replace('.', ':'))}
      ${f('dailyDepartments', 'แผนกที่ครูต้องมีสอนทุกวัน', 'text', daily, `placeholder="อัตโนมัติ: ${esc(auto || '-')}"`)}
      ${f('scoutTime', 'เวลาเรียนวิชาลูกเสือ (ใช้เมื่อไฟล์ไม่ได้ระบุ)', 'text', st.scoutTime || '', 'placeholder="เช่น พุธ 15.00-17.00 เว้นว่าง = ไม่ล็อกเวลา"')}
      ${f('scoutLevels', 'ระดับชั้นที่ล็อกเวลาลูกเสือ', 'text', st.scoutLevels || '', 'placeholder="เช่น ปวช.1 เว้นว่าง = ทุกระดับชั้น"')}
    </div><p class="hint" style="margin-top:12px">ค่าเริ่มต้นตามโจทย์: คาบละ 60 นาที เริ่ม 08.00 จัดได้ถึง 20.00 พักเที่ยง 12.00-13.00 ไม่ควรเรียนเกิน 17.00 น. วิชาลูกเสือของ ปวช.1 เรียนรวมที่สนาม วันพุธ 15.00-17.00 ส่วนระดับชั้นอื่นจัดเวลาได้อิสระ</p>`;
  }

  function bindEditor() {
    const box = $('#dataEditor');
    box.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.f !== undefined) {
        const i = +t.closest('tr').dataset.i;
        state.dataset[state.tab][i][t.dataset.f] = t.value;
        state.datasetId = null;
        onEdit();
      } else if (t.dataset.s !== undefined) {
        state.dataset.settings = state.dataset.settings || {};
        const k = t.dataset.s;
        if (k === 'dailyDepartments') state.dataset.settings[k] = t.value.trim() ? t.value.split(/[,;]/).map(s => s.trim()).filter(Boolean) : null;
        else state.dataset.settings[k] = t.type === 'number' ? Number(t.value) : t.value;
        onEdit();
      }
    });
    box.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) {
        state.dataset[state.tab].splice(+del.dataset.del, 1);
        saveDataset(); recompile(); renderEditor();
        return;
      }
      if (e.target.closest('#addRowBtn')) {
        state.dataset[state.tab].push({});
        renderEditor();
        const inputs = $$('#dataEditor tbody tr:last-child input');
        if (inputs[0]) inputs[0].focus();
      }
    });
    $('#dataTabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (!b) return;
      state.tab = b.dataset.tab;
      renderEditor();
    });
  }

  /* ======================= Saved datasets ======================= */
  async function refreshSavedDatasets() {
    const box = $('#savedDatasets');
    $('#dbModeHint').textContent = window.DB.mode === 'supabase' ? 'บันทึกบนฐานข้อมูล Supabase' : 'ยังไม่ได้เชื่อมต่อ Supabase ข้อมูลจะบันทึกไว้ในเบราว์เซอร์เครื่องนี้';
    try {
      const list = await window.DB.listDatasets();
      if (!list.length) { box.innerHTML = '<p class="hint">ยังไม่มีชุดข้อมูลที่บันทึกไว้</p>'; return; }
      box.innerHTML = list.map(d => `<div class="saved-item">
        <div><div class="name">${esc(d.name)}</div><div class="meta">${d.size_label ? 'ขนาด' + esc(d.size_label) + '  ' : ''}${d.summary ? `ครู ${d.summary.teachers} กลุ่ม ${d.summary.groups} ห้อง ${d.summary.rooms} วิชา ${d.summary.subjects}  ` : ''}${esc(fmtDate(d.created_at))}</div></div>
        <div class="acts"><button type="button" class="btn btn-secondary btn-sm" data-load-ds="${esc(d.id)}">เปิดใช้</button><button type="button" class="btn btn-ghost btn-sm" data-del-ds="${esc(d.id)}">ลบ</button></div>
      </div>`).join('');
    } catch (e) {
      box.innerHTML = `<div class="msg err">${ICONS.err}<span>โหลดรายการไม่สำเร็จ: ${esc(e.message || e)}</span></div>`;
    }
  }

  function bindSaved() {
    $('#saveDatasetForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('#datasetName').value.trim();
      if (!name) return;
      if (!Object.values(P.summarize(state.dataset)).some(Boolean)) { toast('ยังไม่มีข้อมูลให้บันทึก', 'bad'); return; }
      const size = $('#datasetSize').value || M.sizeLabel(state.dataset);
      try {
        state.datasetId = await window.DB.saveDataset(name, size, state.dataset, P.summarize(state.dataset));
        state.datasetName = name;
        saveDataset();
        toast('บันทึกชุดข้อมูลแล้ว', 'ok');
        refreshSavedDatasets();
      } catch (err) { toast('บันทึกไม่สำเร็จ: ' + (err.message || err), 'bad'); }
    });
    $('#datasetName').addEventListener('input', (e) => { state.datasetName = e.target.value; saveDataset(); });
    $('#savedDatasets').addEventListener('click', async (e) => {
      const ld = e.target.closest('[data-load-ds]');
      const dl = e.target.closest('[data-del-ds]');
      try {
        if (ld) {
          const row = await window.DB.loadDataset(ld.dataset.loadDs);
          if (!row) throw new Error('ไม่พบข้อมูล');
          state.dataset = Object.assign(P.emptyDataset(), row.data);
          state.datasetName = row.name; state.datasetId = row.id;
          $('#datasetName').value = row.name;
          state.files = []; renderFileList();
          saveDataset(); recompile(); renderEditor();
          toast(`เปิดใช้ชุดข้อมูล "${row.name}" แล้ว`, 'ok');
        }
        if (dl && confirmDelete()) { await window.DB.deleteDataset(dl.dataset.delDs); refreshSavedDatasets(); toast('ลบชุดข้อมูลแล้ว', 'ok'); }
      } catch (err) { toast('ทำรายการไม่สำเร็จ: ' + (err.message || err), 'bad'); }
    });
  }
  function confirmDelete() { return window.confirm('ต้องการลบรายการนี้ใช่หรือไม่'); }

  /* ======================= Schedule page ======================= */
  let timerId = null, startTime = 0, lastProgress = null, logStart = 0;

  function renderSchedulePage() {
    if (!state.compiled) recompile();
    const c = state.compiled;
    const m = c.model;
    const totalPeriods = m.reqs.reduce((a, r) => a + r.periods, 0);
    $('#scheduleCounts').innerHTML = [
      ['กลุ่มเรียน', m.groups.length], ['ครูผู้สอน', m.teachers.length], ['ห้องเรียน', m.rooms.length],
      ['รายวิชา', m.subjects.length], ['คาบรวมทุกกลุ่ม', totalPeriods], ['ขนาดข้อมูล', M.sizeLabel(state.dataset)]
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
    renderValidation($('#scheduleValidation'), c);
    if (!state.running) {
      $('#startBtn').disabled = !!c.errors.length || !m.groups.length;
      $('#retryBtn').disabled = !state.result || !!c.errors.length;
      $('#viewBtn').disabled = !state.result;
      if (!lastProgress) drawHeat(m, null);
    }
    if (state.result && !state.running && !$('#runResultPanel').dataset.shown) showRunResult(state.result);
  }

  function setStatus(stateName, text) {
    const b = $('#runStatus');
    b.dataset.state = stateName; b.textContent = text;
  }
  function log(text) {
    const li = document.createElement('li');
    const t = state.running || startTime ? fmtClock(performance.now() - logStart) : '';
    li.innerHTML = `<time>${t}</time><span>${esc(text)}</span>`;
    $('#runLog').appendChild(li);
    $('#runLog').scrollTop = 1e6;
  }

  function drawHeat(model, heat) {
    const box = $('#progressGrid');
    const P = model.P, D = model.D;
    if (!box.dataset.sig || box.dataset.sig !== D + 'x' + P) {
      box.dataset.sig = D + 'x' + P;
      box.style.setProperty('--cols', P);
      let h = '';
      for (let d = 0; d < D; d++) {
        h += `<div class="pg-row" style="--cols:${P}"><span class="pg-label">${esc(model.days[d])}</span>`;
        for (let p = 0; p < P; p++) h += `<span class="pg-cell${model.periods[p].isLunch ? ' lunch' : ''}${model.periods[p].late ? ' late' : ''}" data-s="${d * P + p}"></span>`;
        h += '</div>';
      }
      box.innerHTML = h;
    }
    const cells = box.querySelectorAll('.pg-cell');
    cells.forEach(c => {
      const s = +c.dataset.s;
      const v = heat ? heat[s] || 0 : 0;
      c.classList.toggle('on', v > 0);
      c.style.opacity = v > 0 ? String(0.25 + v * 0.75) : '';
    });
  }

  function startRun(isRetry) {
    if (state.running) return;
    recompile();
    const c = state.compiled;
    if (c.errors.length) { toast('ยังมีข้อมูลที่ต้องแก้ไขก่อนจัดตาราง', 'bad'); location.hash = '#/import'; return; }
    const model = c.model;
    let worker;
    try { worker = new Worker('js/solver.worker.js'); }
    catch (e) { toast('เบราว์เซอร์ไม่รองรับการทำงานเบื้องหลัง (Web Worker) กรุณาเปิดผ่านเว็บเซิร์ฟเวอร์', 'bad'); return; }
    state.worker = worker;
    state.running = true;
    lastProgress = null;
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    const timeLimit = +$('#timeLimit').value || 30;
    $('#runLog').innerHTML = '';
    $('#runResultPanel').hidden = true;
    $('#runResultPanel').dataset.shown = '';
    startTime = performance.now(); logStart = startTime;
    setStatus('running', isRetry ? 'กำลังสร้างตารางแบบใหม่' : 'กำลังจัดตาราง');
    $('#runPhase').textContent = 'กำลังเตรียมข้อมูล...';
    $('#runTimer').classList.add('running');
    $('#progressBar').style.width = '2%';
    ['statPlaced', 'statBest', 'statIter', 'statTime'].forEach(id => { $('#' + id).textContent = '-'; });
    $('#startBtn').disabled = true; $('#retryBtn').disabled = true; $('#cancelBtn').disabled = false; $('#viewBtn').disabled = true;
    log(`เริ่มจัดตาราง ${model.groups.length} กลุ่มเรียน ${model.reqs.length} รายการวิชา-กลุ่ม (เวลาค้นหาสูงสุด ${timeLimit} วินาที)`);
    drawHeat(model, null);
    timerId = setInterval(() => {
      const el = performance.now() - startTime;
      $('#runTimer').textContent = fmtClock(el);
      $('#statTime').textContent = fmtSeconds(el);
    }, 100);
    let loggedPlaced = false, loggedZero = false;

    worker.onmessage = (ev) => {
      const { type, data } = ev.data;
      if (type === 'progress') {
        lastProgress = data;
        if (data.heat) drawHeat(model, data.heat);
        if (data.placed !== undefined) $('#statPlaced').textContent = `${fmtNum(data.placed)} / ${fmtNum(data.total)} บล็อก`;
        if (data.phase === 'ifs') {
          $('#runPhase').textContent = `กำลังวางคาบเรียนลงตาราง ${data.placed} จาก ${data.total} บล็อก`;
          $('#progressBar').style.width = (5 + 35 * data.placed / Math.max(1, data.total)) + '%';
        } else if (data.phase === 'ifs-done') {
          const tierText = { 1: 'แบบเข้มงวด (ไม่เกินเวลาเลิก และเลี่ยงเวลาครูไม่สะดวก)', 2: 'แบบไม่เกินเวลาเลิก', 3: 'แบบผ่อนเงื่อนไข "ถ้าเป็นไปได้"' }[data.tier] || '';
          if (data.placed === data.total) {
            if (!loggedPlaced) log(`วางคาบเรียนครบทุกบล็อก ${tierText}`);
            loggedPlaced = true;
            $('#progressBar').style.width = '40%';
          } else log(`รอบ${tierText} วางได้ ${data.placed}/${data.total} บล็อก ลองรอบถัดไป`);
        } else if (data.phase === 'sa') {
          $('#runPhase').textContent = data.bestViol === 0 ? 'ได้ตารางที่ไม่ละเมิดเงื่อนไขแล้ว กำลังเกลาให้คาบเรียนต่อเนื่อง' : 'กำลังย้ายและสลับคาบเพื่อลดการละเมิดเงื่อนไข';
          $('#progressBar').style.width = Math.min(98, 40 + 60 * data.elapsed / data.limit) + '%';
          $('#statBest').textContent = fmtNum(data.bestViol);
          $('#statIter').textContent = fmtNum(data.iter);
          if (data.bestViol === 0 && !loggedZero) { loggedZero = true; log('พบตารางที่ไม่ละเมิดเงื่อนไขใดเลย'); }
        }
      } else if (type === 'done') {
        finishRun();
        const result = {
          model, entries: data.entries, evaluation: data.evaluation, stats: data.stats,
          createdAt: new Date().toISOString(), datasetName: state.datasetName || 'ชุดข้อมูลปัจจุบัน', datasetId: state.datasetId
        };
        state.result = result; state.resultIndex = null; state.entity = 'all';
        $('#viewBtn').disabled = false;
        saveResult();
        const ev2 = data.evaluation;
        setStatus(ev2.hardCount === 0 && ev2.softCount === 0 ? 'done' : (ev2.hardCount === 0 ? 'warn' : 'error'),
          ev2.hardCount === 0 && ev2.softCount === 0 ? 'เสร็จสิ้น ไม่มีการละเมิด' : `เสร็จสิ้น ละเมิด ${ev2.hardCount + ev2.softCount} ครั้ง`);
        $('#runPhase').textContent = `จัดตารางเสร็จใน ${fmtSeconds(data.stats.elapsed)}`;
        $('#progressBar').style.width = '100%';
        $('#statIter').textContent = fmtNum(data.stats.iterations);
        $('#statBest').textContent = fmtNum(ev2.hardCount + ev2.softCount);
        log(`เสร็จสิ้น ละเมิดเงื่อนไขบังคับ ${ev2.hardCount} ครั้ง เงื่อนไขถ้าเป็นไปได้ ${ev2.softCount} ครั้ง`);
        showRunResult(result);
        autoSaveResult(result);
      } else if (type === 'error') {
        finishRun();
        setStatus('error', 'เกิดข้อผิดพลาด');
        $('#runPhase').textContent = data.message;
        log('ผิดพลาด: ' + data.message);
        toast(data.message, 'bad');
      }
    };
    worker.onerror = (e) => {
      finishRun();
      setStatus('error', 'เกิดข้อผิดพลาด');
      $('#runPhase').textContent = (e && e.message) || 'ตัวจัดตารางทำงานผิดพลาด';
      e.preventDefault && e.preventDefault();
    };
    worker.postMessage({ type: 'start', model, options: { seed, timeLimit } });
  }

  function finishRun() {
    state.running = false;
    clearInterval(timerId);
    $('#runTimer').classList.remove('running');
    $('#runTimer').textContent = fmtClock(performance.now() - startTime);
    if (state.worker) { state.worker.terminate(); state.worker = null; }
    $('#cancelBtn').disabled = true;
    $('#startBtn').disabled = false;
    $('#retryBtn').disabled = false;
    $('#viewBtn').disabled = !state.result;
  }

  function cancelRun() {
    if (!state.running) return;
    finishRun();
    setStatus('cancelled', 'ยกเลิกแล้ว');
    $('#runPhase').textContent = 'ยกเลิกการจัดตารางแล้ว' + (state.result ? ' ผลลัพธ์ก่อนหน้ายังเปิดดูได้' : '');
    $('#progressBar').style.width = '0%';
    log('ผู้ใช้ยกเลิกการจัดตาราง');
  }

  function showRunResult(result) {
    const ev = result.evaluation;
    const panel = $('#runResultPanel');
    panel.hidden = false;
    panel.dataset.shown = '1';
    const card = (k, v, cls) => `<div class="rs-card ${cls || ''}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    $('#runResultSummary').innerHTML =
      card('ละเมิดเงื่อนไขบังคับ', ev.hardCount + ' ครั้ง', ev.hardCount ? 'bad' : 'good') +
      card('ละเมิดเงื่อนไขถ้าเป็นไปได้', ev.softCount + ' ครั้ง', ev.softCount ? 'bad' : 'good') +
      card('จำนวนข้อที่ละเมิด', `${ev.violatedRules} จาก ${ev.rows.length} ข้อ`, ev.violatedRules ? 'bad' : 'good') +
      card('เวลาที่ใช้จัดตาราง', fmtSeconds(result.stats.elapsed));
    $('#runReport').innerHTML = '<h2 style="margin-bottom:12px">ผลตรวจเงื่อนไขทั้ง 21 ข้อ</h2>' + R.reportHTML(ev);
  }

  async function autoSaveResult(result) {
    try {
      result.savedId = await window.DB.saveSchedule(schedulePayload(result));
      saveResult();
      if (window.DB.mode === 'supabase') toast('บันทึกผลการจัดตารางลงฐานข้อมูลแล้ว', 'ok');
    } catch (e) {
      toast('บันทึกผลลงฐานข้อมูลไม่สำเร็จ: ' + (e.message || e), 'bad');
    }
  }
  function schedulePayload(result) {
    return {
      dataset_id: result.datasetId || null,
      dataset_name: result.datasetName,
      result: { model: result.model, entries: result.entries, stats: result.stats, createdAt: result.createdAt },
      report: result.evaluation,
      hard_violations: result.evaluation.hardCount,
      soft_violations: result.evaluation.softCount,
      duration_ms: Math.round(result.stats.elapsed),
      seed: result.stats.seed
    };
  }

  /* ======================= Results page ======================= */
  function getIndex() {
    if (!state.result) return null;
    if (!state.resultIndex) state.resultIndex = R.buildIndex(state.result.model, state.result.entries);
    return state.resultIndex;
  }

  function renderResults() {
    const has = !!state.result;
    $('#resultsEmpty').hidden = has;
    $('#resultsBody').hidden = !has;
    $('#exportAll').hidden = !has;
    refreshHistory();
    if (!has) { $('#resultsLead').textContent = 'ยังไม่มีผลการจัดตาราง'; $('#historyPanel').hidden = true; return; }
    const r = state.result, ev = r.evaluation;
    $('#resultsLead').textContent = `${r.datasetName || ''} สร้างเมื่อ ${fmtDate(r.createdAt)} ใช้เวลา ${fmtSeconds(r.stats.elapsed)} ละเมิดเงื่อนไขบังคับ ${ev.hardCount} ครั้ง และเงื่อนไขถ้าเป็นไปได้ ${ev.softCount} ครั้ง`;
    $$('#viewTabs [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
    const model = r.model;
    const container = $('#ttContainer');
    const chips = $('#entityChips');
    if (state.view === 'report') {
      chips.innerHTML = '';
      container.innerHTML = `<div class="panel"><div class="result-summary">${
        [['ละเมิดเงื่อนไขบังคับ', ev.hardCount + ' ครั้ง', ev.hardCount], ['ละเมิดเงื่อนไขถ้าเป็นไปได้', ev.softCount + ' ครั้ง', ev.softCount],
          ['จำนวนข้อที่ละเมิด', `${ev.violatedRules} จาก ${ev.rows.length} ข้อ`, ev.violatedRules], ['เวลาที่ใช้จัดตาราง', fmtSeconds(r.stats.elapsed), 0]]
          .map(([k, v, bad]) => `<div class="rs-card ${bad ? 'bad' : 'good'}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')
      }</div>${R.reportHTML(ev, { withExport: true })}</div>`;
      return;
    }
    const list = R.entityList(model, state.view);
    if (state.entity !== 'all' && !list.some(x => x.id === state.entity)) state.entity = 'all';
    chips.innerHTML = `<button type="button" class="chip" data-entity="all" aria-pressed="${state.entity === 'all'}">ทั้งหมด (${list.length})</button>` +
      list.map(x => `<button type="button" class="chip" data-entity="${x.id}" aria-pressed="${state.entity === x.id}">${esc(x.name)}</button>`).join('');
    const idx = getIndex();
    const ids = state.entity === 'all' ? list.map(x => x.id) : [state.entity];
    container.innerHTML = ids.map(id => R.cardHTML(model, R.grid(model, idx, state.view, id), true)).join('');
  }

  function gridsFor(view) {
    const model = state.result.model, idx = getIndex();
    return R.entityList(model, view).map(x => R.grid(model, idx, view, x.id));
  }

  async function runExport(fmt, grids, filename, withReport) {
    const model = state.result.model;
    const ev = state.result.evaluation;
    const name = safeFileName(filename);
    try {
      if (fmt === 'pdf') {
        toast('กำลังสร้างไฟล์ PDF...', 'info', 2500);
        await X.exportPDF(model, grids, name, null, withReport ? ev : null);
      } else if (fmt === 'xlsx') await X.exportXLSX(model, grids, name, withReport ? ev : null);
      else if (fmt === 'csv') X.exportCSV(model, grids, name);
      else if (fmt === 'json') X.exportJSON(model, grids, name, withReport ? { constraints: ev.rows.map(r => ({ no: r.no, text: r.text, type: r.kind, violated: r.violated ? 'ใช่' : 'ไม่', count: r.count, details: r.details })), hardViolations: ev.hardCount, softViolations: ev.softCount } : null);
      toast('ส่งออกไฟล์เรียบร้อย', 'ok');
    } catch (e) {
      toast('ส่งออกไม่สำเร็จ: ' + (e.message || e), 'bad', 6000);
    }
  }

  async function exportReport(fmt) {
    const ev = state.result.evaluation, model = state.result.model;
    const name = safeFileName('ผลตรวจเงื่อนไข-' + (model.settings.term || '').replace('/', '-'));
    try {
      if (fmt === 'pdf') await X.exportReportPDF(ev, model, name);
      else if (fmt === 'xlsx') await X.exportReportXLSX(ev, name);
      else if (fmt === 'csv') X.exportReportCSV(ev, name);
      else X.exportJSON(model, [], name, { constraints: ev.rows, hardViolations: ev.hardCount, softViolations: ev.softCount });
      toast('ส่งออกไฟล์เรียบร้อย', 'ok');
    } catch (e) { toast('ส่งออกไม่สำเร็จ: ' + (e.message || e), 'bad', 6000); }
  }

  function bindResults() {
    $('#viewTabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      state.view = b.dataset.view; state.entity = 'all';
      renderResults();
    });
    $('#entityChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-entity]');
      if (!b) return;
      state.entity = b.dataset.entity === 'all' ? 'all' : +b.dataset.entity;
      renderResults();
    });
    $('#ttContainer').addEventListener('click', (e) => {
      const b = e.target.closest('[data-export]');
      if (b) {
        const model = state.result.model;
        const g = R.grid(model, getIndex(), b.dataset.view, +b.dataset.id);
        runExport(b.dataset.export, [g], g.title, false);
        return;
      }
      const rb = e.target.closest('[data-export-report]');
      if (rb) exportReport(rb.dataset.exportReport);
    });
    $('#exportAll').addEventListener('click', (e) => {
      const b = e.target.closest('[data-export-all]');
      if (!b || !state.result) return;
      const fmt = b.dataset.exportAll;
      const scope = $('#exportScope').value;
      const term = (state.result.model.settings.term || '').replace('/', '-');
      if (scope === 'view' && state.view === 'report') { exportReport(fmt); return; }
      if (scope === 'all') {
        const grids = gridsFor('teacher').concat(gridsFor('group'), gridsFor('room'));
        runExport(fmt, grids, `ตารางทั้งหมด-${term}`, true);
      } else {
        const label = { teacher: 'ตารางสอนครูทั้งหมด', group: 'ตารางเรียนทุกกลุ่ม', room: 'ตารางการใช้ห้องทั้งหมด' }[state.view];
        runExport(fmt, gridsFor(state.view), `${label}-${term}`, false);
      }
    });
    $('#saveResultBtn').addEventListener('click', async () => {
      if (!state.result) return;
      try {
        state.result.savedId = await window.DB.saveSchedule(schedulePayload(state.result));
        saveResult();
        toast(window.DB.mode === 'supabase' ? 'บันทึกผลลงฐานข้อมูลแล้ว' : 'บันทึกผลไว้ในเบราว์เซอร์แล้ว', 'ok');
        refreshHistory();
      } catch (e) { toast('บันทึกไม่สำเร็จ: ' + (e.message || e), 'bad'); }
    });
    $('#savedResults').addEventListener('click', async (e) => {
      const ld = e.target.closest('[data-load-rs]');
      const dl = e.target.closest('[data-del-rs]');
      try {
        if (ld) {
          const row = await window.DB.loadSchedule(ld.dataset.loadRs);
          if (!row) throw new Error('ไม่พบข้อมูล');
          const res = row.result || {};
          state.result = { model: res.model, entries: res.entries, stats: res.stats, evaluation: row.report, createdAt: res.createdAt || row.created_at, datasetName: row.dataset_name, savedId: row.id };
          state.resultIndex = null; state.entity = 'all';
          saveResult();
          renderResults();
          toast('เปิดผลการจัดตารางที่บันทึกไว้แล้ว', 'ok');
        }
        if (dl && confirmDelete()) { await window.DB.deleteSchedule(dl.dataset.delRs); refreshHistory(); toast('ลบผลที่บันทึกไว้แล้ว', 'ok'); }
      } catch (err) { toast('ทำรายการไม่สำเร็จ: ' + (err.message || err), 'bad'); }
    });
  }

  async function refreshHistory() {
    const box = $('#savedResults');
    try {
      const list = await window.DB.listSchedules();
      $('#historyPanel').hidden = !list.length;
      box.innerHTML = list.map(r => `<div class="saved-item">
        <div><div class="name">${esc(r.dataset_name || 'ไม่ระบุชื่อ')}</div>
        <div class="meta">${esc(fmtDate(r.created_at))}  ละเมิดบังคับ ${r.hard_violations} ครั้ง  ถ้าเป็นไปได้ ${r.soft_violations} ครั้ง  ใช้เวลา ${fmtSeconds(r.duration_ms || 0)}${state.result && state.result.savedId === r.id ? '  (กำลังแสดง)' : ''}</div></div>
        <div class="acts"><button type="button" class="btn btn-secondary btn-sm" data-load-rs="${esc(r.id)}">เปิดดู</button><button type="button" class="btn btn-ghost btn-sm" data-del-rs="${esc(r.id)}">ลบ</button></div>
      </div>`).join('');
    } catch (e) {
      $('#historyPanel').hidden = false;
      box.innerHTML = `<div class="msg err">${ICONS.err}<span>โหลดรายการไม่สำเร็จ: ${esc(e.message || e)}</span></div>`;
    }
  }

  /* ======================= Modals ======================= */
  function bindModals() {
    const guide = $('#guideModal'), dbm = $('#dbModal');
    $('#guideBtn').addEventListener('click', () => guide.showModal());
    $$('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
    [guide, dbm].forEach(d => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
    $$('.guide-toc a').forEach(a => a.addEventListener('click', (e) => {
      e.preventDefault();
      const t = document.querySelector(a.getAttribute('href'));
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    $('#dbStatusBtn').addEventListener('click', () => {
      const cfg = window.DB.getConfig();
      $('#sbUrl').value = cfg.url; $('#sbKey').value = cfg.key;
      $('#dbMsg').textContent = window.DB.mode === 'supabase' ? 'เชื่อมต่อ Supabase อยู่' : (window.DB.lastError ? 'เชื่อมต่อไม่สำเร็จ: ' + window.DB.lastError : 'ตอนนี้เก็บข้อมูลในเบราว์เซอร์เครื่องนี้');
      $('#dbMsg').className = 'db-msg ' + (window.DB.mode === 'supabase' ? 'ok' : (window.DB.lastError ? 'bad' : ''));
      dbm.showModal();
    });
    $('#dbConnect').addEventListener('click', async () => {
      const url = $('#sbUrl').value.trim(), key = $('#sbKey').value.trim();
      if (!url || !key) { $('#dbMsg').textContent = 'กรุณาใส่ Project URL และ anon key'; $('#dbMsg').className = 'db-msg bad'; return; }
      $('#dbMsg').textContent = 'กำลังทดสอบการเชื่อมต่อ...'; $('#dbMsg').className = 'db-msg';
      const r = await window.DB.connect(url, key);
      if (r.ok) {
        window.DB.saveConfig(url, key);
        $('#dbMsg').textContent = 'เชื่อมต่อสำเร็จ'; $('#dbMsg').className = 'db-msg ok';
        updateDbPill(); refreshSavedDatasets(); refreshHistory();
        setTimeout(() => dbm.close(), 700);
      } else {
        $('#dbMsg').textContent = 'เชื่อมต่อไม่สำเร็จ: ' + (r.error || '') + ' (ตรวจสอบว่ารัน supabase/schema.sql แล้ว)';
        $('#dbMsg').className = 'db-msg bad';
        updateDbPill();
      }
    });
    $('#dbDisconnect').addEventListener('click', () => {
      window.DB.useLocal(); updateDbPill(); refreshSavedDatasets(); refreshHistory();
      dbm.close(); toast('เปลี่ยนเป็นการเก็บข้อมูลในเบราว์เซอร์', 'info');
    });
  }

  function updateDbPill() {
    const dot = $('#dbDot'), txt = $('#dbStatusText');
    dot.className = 'dot';
    if (window.DB.mode === 'supabase') { dot.classList.add('ok'); txt.textContent = 'Supabase เชื่อมต่อแล้ว'; }
    else if (window.DB.lastError) { dot.classList.add('bad'); txt.textContent = 'ฐานข้อมูลเชื่อมต่อไม่ได้'; }
    else { dot.classList.add('local'); txt.textContent = 'เก็บในเครื่อง'; }
  }

  /* ======================= Init ======================= */
  function bindImport() {
    const dz = $('#dropzone'), input = $('#fileInput');
    input.addEventListener('change', () => { handleFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));
    $('#clearDataBtn').addEventListener('click', () => {
      if (!window.confirm('ล้างข้อมูลที่นำเข้าทั้งหมดใช่หรือไม่')) return;
      state.dataset = P.emptyDataset(); state.files = []; state.datasetName = ''; state.datasetId = null;
      $('#datasetName').value = '';
      renderFileList(); saveDataset(); recompile(); renderEditor();
    });
    $('#toScheduleBtn').addEventListener('click', () => { location.hash = '#/schedule'; });
  }

  function bindSchedule() {
    $('#startBtn').addEventListener('click', () => startRun(false));
    $('#cancelBtn').addEventListener('click', cancelRun);
    $('#retryBtn').addEventListener('click', () => startRun(true));
    $('#viewBtn').addEventListener('click', () => { location.hash = '#/results'; });
  }

  async function init() {
    bindImport(); bindEditor(); bindSaved(); bindSchedule(); bindResults(); bindModals();
    $('#datasetName').value = state.datasetName;
    recompile();
    renderEditor();
    window.addEventListener('hashchange', route);
    route();
    await window.DB.init();
    updateDbPill();
    refreshSavedDatasets();
    if (!$('#page-results').hidden) refreshHistory();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
