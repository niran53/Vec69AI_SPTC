/* =========================================================================
 * db.js  จัดเก็บข้อมูล
 * - ถ้าตั้งค่า Supabase แล้ว: ใช้ตาราง datasets และ schedules (ดู supabase/schema.sql)
 * - ถ้ายังไม่ตั้งค่า: เก็บใน localStorage ของเบราว์เซอร์
 * ========================================================================= */
(function () {
  'use strict';
  const { store, libs } = window.U;
  const LS_CFG = 'tt.supabase';
  const LS_DS = 'tt.local.datasets';
  const LS_RS = 'tt.local.schedules';

  let client = null;
  let mode = 'local'; // 'local' | 'supabase'
  let lastError = '';
  let cache = null;

  function getConfig() {
    // ใช้ค่าจาก js/config.js เท่านั้น (ไม่มีหน้าตั้งค่าบนเว็บแล้ว)
    const app = window.APP_CONFIG || {};
    return { url: app.SUPABASE_URL || '', key: app.SUPABASE_ANON_KEY || '', disabled: false };
  }

  async function connect(url, key) {
    lastError = '';
    url = String(url || '').trim().replace(/\/(rest\/v1)?\/?$/, '');
    key = String(key || '').trim();
    if (!url || !key) { client = null; mode = 'local'; return { ok: false, local: true }; }
    try {
      const sb = await libs.supabase();
      // ใช้ client เดิมถ้า URL/key ไม่เปลี่ยน (กันคำเตือน Multiple GoTrueClient instances)
      if (!cache || cache.url !== url || cache.key !== key) {
        cache = { url, key, c: sb.createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'tt-sb' } }) };
      }
      const c = cache.c;
      // ไม่ใช้ head:true เพราะถ้าผิดพลาดจะไม่มีข้อความบอกสาเหตุ
      const { error } = await c.from('datasets').select('id').limit(1);
      if (error) throw error;
      client = c; mode = 'supabase';
      return { ok: true };
    } catch (e) {
      client = null; mode = 'local';
      lastError = explain(e);
      console.warn('[ฐานข้อมูล] เชื่อมต่อ Supabase ไม่สำเร็จ:', lastError, e);
      return { ok: false, error: lastError };
    }
  }

  /** แปลงข้อผิดพลาดจาก Supabase เป็นข้อความที่อ่านเข้าใจ */
  function explain(e) {
    if (!e) return 'ไม่ทราบสาเหตุ';
    const code = String(e.code || ''), msg = String(e.message || e.error_description || e.hint || '');
    const all = (code + ' ' + msg + ' ' + (e.details || '')).toLowerCase();
    if (code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table|schema cache/.test(all))
      return 'ยังไม่มีตาราง datasets/schedules ในฐานข้อมูล ให้เปิด SQL Editor ใน Supabase แล้วรันไฟล์ supabase/schema.sql';
    if (code === '42501' || /permission denied|row-level security/.test(all))
      return 'ไม่มีสิทธิ์อ่านตาราง ให้รันไฟล์ supabase/schema.sql ซ้ำเพื่อสร้างสิทธิ์ (policy)';
    if (/invalid api key|jwt|401|no api key/.test(all) || e.status === 401)
      return 'anon public key ไม่ถูกต้อง คัดลอกใหม่จาก Project Settings > API';
    if (/failed to fetch|networkerror|load failed|enotfound/.test(all))
      return 'ติดต่อ Project URL ไม่ได้ ตรวจสอบ URL (ต้องเป็น https://xxxx.supabase.co) หรือโปรเจกต์ถูกพักไว้ (Paused)';
    if (/โหลดไลบรารี/.test(msg)) return msg;
    if (msg) return msg + (code ? ' (' + code + ')' : '');
    if (e.status) return 'เซิร์ฟเวอร์ตอบกลับรหัส ' + e.status + (e.status === 404 ? ' ยังไม่มีตาราง ให้รันไฟล์ supabase/schema.sql' : '');
    try { const j = JSON.stringify(e); if (j && j !== '{}') return j; } catch (x) { /* ไม่ต้องทำอะไร */ }
    return String(e);
  }

  async function init() {
    const cfg = getConfig();
    if (cfg.disabled || !cfg.url || !cfg.key) { mode = 'local'; return { ok: false, local: true }; }
    return connect(cfg.url, cfg.key);
  }

  function saveConfig(url, key) { store(LS_CFG, { url, key }); }
  function useLocal() { store(LS_CFG, Object.assign({}, store(LS_CFG) || {}, { disabled: true })); client = null; mode = 'local'; }

  const uid = () => 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------------- datasets ---------------- */
  async function listDatasets() {
    if (mode === 'supabase') {
      const { data, error } = await client.from('datasets').select('id,name,size_label,summary,created_at').order('created_at', { ascending: false }).limit(50);
      if (error) throw error;
      return data;
    }
    return (store(LS_DS) || []).map(d => ({ id: d.id, name: d.name, size_label: d.size_label, summary: d.summary, created_at: d.created_at }));
  }
  async function saveDataset(name, sizeLabel, data, summary) {
    if (mode === 'supabase') {
      const { data: row, error } = await client.from('datasets').insert({ name, size_label: sizeLabel, data, summary }).select('id').single();
      if (error) throw error;
      return row.id;
    }
    const list = store(LS_DS) || [];
    const id = uid();
    list.unshift({ id, name, size_label: sizeLabel, data, summary, created_at: new Date().toISOString() });
    store(LS_DS, list.slice(0, 30));
    return id;
  }
  async function loadDataset(id) {
    if (mode === 'supabase') {
      const { data, error } = await client.from('datasets').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    }
    return (store(LS_DS) || []).find(d => d.id === id);
  }
  async function deleteDataset(id) {
    if (mode === 'supabase') {
      const { error } = await client.from('datasets').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    store(LS_DS, (store(LS_DS) || []).filter(d => d.id !== id));
  }

  /* ---------------- schedules ---------------- */
  async function listSchedules() {
    if (mode === 'supabase') {
      const { data, error } = await client.from('schedules').select('id,dataset_name,hard_violations,soft_violations,duration_ms,seed,created_at').order('created_at', { ascending: false }).limit(30);
      if (error) throw error;
      return data;
    }
    return (store(LS_RS) || []).map(r => ({ id: r.id, dataset_name: r.dataset_name, hard_violations: r.hard_violations, soft_violations: r.soft_violations, duration_ms: r.duration_ms, seed: r.seed, created_at: r.created_at }));
  }
  async function saveSchedule(payload) {
    // payload: { dataset_id, dataset_name, result, report, hard_violations, soft_violations, duration_ms, seed }
    if (mode === 'supabase') {
      const body = Object.assign({}, payload);
      if (body.dataset_id && String(body.dataset_id).startsWith('L')) body.dataset_id = null;
      const { data, error } = await client.from('schedules').insert(body).select('id').single();
      if (error) throw error;
      return data.id;
    }
    const list = store(LS_RS) || [];
    const id = uid();
    list.unshift(Object.assign({ id, created_at: new Date().toISOString() }, payload));
    // จำกัดจำนวนเพื่อไม่ให้เกินพื้นที่เบราว์เซอร์
    let keep = list.slice(0, 10);
    while (keep.length && store(LS_RS, keep) === null) keep = keep.slice(0, keep.length - 1);
    return id;
  }
  async function loadSchedule(id) {
    if (mode === 'supabase') {
      const { data, error } = await client.from('schedules').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    }
    return (store(LS_RS) || []).find(r => r.id === id);
  }
  async function deleteSchedule(id) {
    if (mode === 'supabase') {
      const { error } = await client.from('schedules').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    store(LS_RS, (store(LS_RS) || []).filter(r => r.id !== id));
  }

  window.DB = {
    init, connect, getConfig, saveConfig, useLocal,
    get mode() { return mode; }, get lastError() { return lastError; },
    listDatasets, saveDataset, loadDataset, deleteDataset,
    listSchedules, saveSchedule, loadSchedule, deleteSchedule
  };
})();
