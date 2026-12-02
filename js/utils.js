/* =========================================================================
 * utils.js  ฟังก์ชันช่วยทั่วไป และตัวโหลดไลบรารีภายนอกแบบโหลดเมื่อจำเป็น
 * ========================================================================= */
(function () {
  'use strict';

  const $ = (sel, ctx) => (ctx || document).querySelector(sel);
  const $$ = (sel, ctx) => Array.from((ctx || document).querySelectorAll(sel));

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const ICONS = {
    err: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.3v.2"/></svg>',
    warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8 2.8 19.5h18.4z"/><path d="M12 9.5v4.5M12 16.8v.2"/></svg>',
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.7v.2"/></svg>',
    del: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  function toast(message, type, ms) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const t = document.createElement('div');
    t.className = 'toast ' + (type || 'info');
    t.setAttribute('role', 'status');
    t.textContent = message;
    box.appendChild(t);
    setTimeout(() => { t.remove(); }, ms || 3800);
  }

  function debounce(fn, ms) {
    let id;
    return function () { const a = arguments; clearTimeout(id); id = setTimeout(() => fn.apply(this, a), ms); };
  }

  function fmtClock(ms) {
    const t = Math.max(0, ms);
    const m = Math.floor(t / 60000), s = Math.floor((t % 60000) / 1000), d = Math.floor((t % 1000) / 100);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + d;
  }
  function fmtSeconds(ms) { return (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + ' วินาที'; }
  function fmtNum(n) { return Number(n || 0).toLocaleString('th-TH'); }
  function fmtDate(d) {
    try { return new Date(d).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return String(d); }
  }

  function download(content, filename, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function safeFileName(s) { return String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '_').slice(0, 120); }

  /* ---------------- โหลดไลบรารีจาก CDN (มีสำรองหลายแหล่ง) ---------------- */
  const loaded = {};
  function loadScript(urls) {
    const list = Array.isArray(urls) ? urls : [urls];
    const key = list[0];
    if (loaded[key]) return loaded[key];
    loaded[key] = new Promise((resolve, reject) => {
      let i = 0;
      const next = () => {
        if (i >= list.length) { delete loaded[key]; reject(new Error('โหลดไลบรารีไม่สำเร็จ ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต')); return; }
        const s = document.createElement('script');
        s.src = list[i++]; s.async = true; s.crossOrigin = 'anonymous';
        s.onload = () => resolve();
        s.onerror = () => { s.remove(); next(); };
        document.head.appendChild(s);
      };
      next();
    });
    return loaded[key];
  }

  const CDN = {
    xlsx: ['https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js', 'https://unpkg.com/xlsx-js-style@1.2.0/dist/xlsx.bundle.js'],
    pdf: ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'],
    pdfWorker: ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'],
    jspdf: ['https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js'],
    h2c: ['https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js'],
    supabase: ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js', 'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js']
  };

  const libs = {
    async xlsx() { if (!window.XLSX) await loadScript(CDN.xlsx); return window.XLSX; },
    async pdf() {
      if (!window.pdfjsLib) await loadScript(CDN.pdf);
      const lib = window.pdfjsLib;
      if (lib && !lib.GlobalWorkerOptions.workerSrc) {
        lib.GlobalWorkerOptions.workerSrc = (document.querySelector('script[src*="pdf.min.js"]') || {}).src
          ? document.querySelector('script[src*="pdf.min.js"]').src.replace('pdf.min.js', 'pdf.worker.min.js') : CDN.pdfWorker[0];
      }
      return lib;
    },
    async jspdf() { if (!window.jspdf) await loadScript(CDN.jspdf); return window.jspdf.jsPDF; },
    async html2canvas() { if (!window.html2canvas) await loadScript(CDN.h2c); return window.html2canvas; },
    async supabase() { if (!window.supabase || !window.supabase.createClient) await loadScript(CDN.supabase); return window.supabase; }
  };

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { return null; }
    return value;
  }

  window.U = { $, $$, esc, ICONS, toast, debounce, fmtClock, fmtSeconds, fmtNum, fmtDate, download, safeFileName, loadScript, libs, store };
})();
