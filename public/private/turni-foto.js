/* Uni & Turni — import turni da foto del tabellone (riga per riga) e sequenza rapida.
   Si aggancia alla finestra "Carica i turni" esistente: non cambia il salvataggio,
   i turni passano sempre dalla tabella di verifica prima di essere salvati. */
(function () {
  'use strict';

  const MAP_KEY = 'uni-turni-sigle-extra-v1';
  const st = {
    img: null,        // immagine originale
    work: null,       // canvas ruotato su cui si lavora
    rot: 0,           // rotazione a scatti di 90°
    tilt: 0,          // inclinazione fine in gradi
    sel: null,        // {x,y,w,h} nelle coordinate del canvas di lavoro
    drag: null,
    scale: 1,
    worker: null,
    workerWL: '',
    busy: false
  };

  /* ---------- stile ---------- */
  const css = document.createElement('style');
  css.textContent = `
  .tf-panel{border:1px solid rgba(127,127,127,.25);border-radius:12px;padding:12px 14px;margin:0 0 14px}
  .tf-panel>summary{cursor:pointer;font-weight:600;list-style:none}
  .tf-panel>summary::-webkit-details-marker{display:none}
  .tf-panel>summary::before{content:'▸ ';}
  .tf-panel[open]>summary::before{content:'▾ ';}
  .tf-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:10px 0}
  .tf-row .field{margin:0;min-width:110px;flex:1}
  .tf-canvas-wrap{position:relative;margin:8px 0;border-radius:8px;overflow:hidden;background:#111;max-height:60vh;overflow:auto}
  .tf-canvas-wrap canvas{display:block;width:100%;height:auto;touch-action:none;cursor:crosshair}
  .tf-help{font-size:12px;opacity:.75;margin:4px 0}
  .tf-cells{display:flex;gap:2px;overflow-x:auto;padding:4px 0;margin:6px 0}
  .tf-cells canvas{height:34px;width:auto;border:1px solid rgba(127,127,127,.3);border-radius:3px;background:#fff}
  .tf-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin:10px 0 14px}
  .tf-cal .tf-h{font-size:11px;text-align:center;opacity:.7}
  .tf-cal .tf-d{border:1px solid rgba(127,127,127,.25);border-radius:8px;padding:3px 4px;min-height:48px;font-size:11px}
  .tf-cal .tf-d.tf-empty{border-style:dashed;opacity:.45}
  .tf-cal .tf-d select{width:100%;font-size:13px;font-weight:600;padding:2px;margin-top:2px}
  .tf-cal .tf-d.tf-off{visibility:hidden}
  `;
  document.head.appendChild(css);

  /* ---------- utilità ---------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const codes = () => Object.keys(SHIFT_LABELS);
  const pad = (n) => String(n).padStart(2, '0');
  const daysIn = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };

  function loadMap() {
    try { return localStorage.getItem(MAP_KEY) || ''; } catch (e) { return ''; }
  }
  function saveMap(v) { try { localStorage.setItem(MAP_KEY, v); } catch (e) { /* ignora */ } }
  // "FE=F, RR=R, /=R" -> {FE:'F', RR:'R', '/':'R'}
  function parseMap(text) {
    const out = {};
    for (const part of String(text || '').split(/[,;\n]+/)) {
      const m = part.split('=');
      if (m.length !== 2) continue;
      const k = m[0].trim().toUpperCase(), v = m[1].trim().toUpperCase();
      if (k && SHIFT_LABELS[v]) out[k] = v;
    }
    return out;
  }

  // Trasforma una sigla letta (o scritta) in un codice dell'app, oppure null.
  function toCode(tok, extra) {
    const t = String(tok || '').trim().toUpperCase();
    if (!t) return null;
    if (extra[t]) return extra[t];
    if (SHIFT_LABELS[t]) return t;
    const n = typeof normalizeShiftCode === 'function' ? normalizeShiftCode(t) : null;
    return n || null;
  }

  // Spezza un gruppo di lettere attaccate ("MMPNSRR") in sigle valide, le più lunghe prima.
  function splitRun(tok, extra) {
    const keys = [...new Set([...codes(), ...Object.keys(extra)])].sort((a, b) => b.length - a.length);
    const out = [];
    let s = String(tok).toUpperCase();
    while (s.length) {
      const k = keys.find(k => s.startsWith(k));
      if (!k) return null;
      out.push(extra[k] || k);
      s = s.slice(k.length);
    }
    return out;
  }

  // Sequenza "M M P N S R R - ? L" -> righe per la tabella di verifica.
  function parseSequence(text, month, startDay) {
    const extra = parseMap(loadMap());
    const [y, m] = month.split('-').map(Number);
    const last = daysIn(month);
    const rows = [], warnings = [];
    let day = Math.max(1, Number(startDay) || 1);
    const tokens = String(text || '').split(/[\s,;|]+/).filter(Boolean);
    for (const raw of tokens) {
      if (day > last) { warnings.push(`sigle oltre il giorno ${last} ignorate`); break; }
      if (/^[-._·]$/.test(raw)) { day++; continue; }          // giorno senza turno
      if (raw === '?') { warnings.push(`giorno ${day} da inserire a mano`); day++; continue; }
      let list = [toCode(raw, extra)];
      if (!list[0]) list = splitRun(raw, extra);
      if (!list) { warnings.push(`giorno ${day}: sigla "${raw}" non riconosciuta`); day++; continue; }
      for (const code of list) {
        if (day > last) break;
        rows.push({ date: `${y}-${pad(m)}-${pad(day)}`, code, notes: '', status: null });
        day++;
      }
    }
    return { rows, warnings };
  }

  /* ---------- immagine ---------- */
  function buildWork() {
    if (!st.img) return;
    const ang = ((st.rot * 90 + st.tilt) * Math.PI) / 180;
    const w = st.img.naturalWidth, h = st.img.naturalHeight;
    const cos = Math.abs(Math.cos(ang)), sin = Math.abs(Math.sin(ang));
    const W = Math.round(w * cos + h * sin), H = Math.round(w * sin + h * cos);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.translate(W / 2, H / 2); g.rotate(ang); g.drawImage(st.img, -w / 2, -h / 2);
    st.work = c;
    st.sel = null;
  }

  function nDays() { return Math.max(1, Math.min(31, Number($('tf-ndays')?.value) || 1)); }

  function draw() {
    const cv = $('tf-canvas');
    if (!cv || !st.work) return;
    const maxW = 1400;
    st.scale = Math.min(1, maxW / st.work.width);
    cv.width = Math.round(st.work.width * st.scale);
    cv.height = Math.round(st.work.height * st.scale);
    const g = cv.getContext('2d');
    g.drawImage(st.work, 0, 0, cv.width, cv.height);
    if (!st.sel) return;
    const s = st.scale, r = st.sel;
    g.fillStyle = 'rgba(0,0,0,.45)';
    g.fillRect(0, 0, cv.width, r.y * s);
    g.fillRect(0, (r.y + r.h) * s, cv.width, cv.height);
    g.fillRect(0, r.y * s, r.x * s, r.h * s);
    g.fillRect((r.x + r.w) * s, r.y * s, cv.width, r.h * s);
    g.strokeStyle = '#ffb020'; g.lineWidth = 2;
    g.strokeRect(r.x * s, r.y * s, r.w * s, r.h * s);
    const n = nDays();
    g.strokeStyle = 'rgba(255,176,32,.8)'; g.lineWidth = 1;
    for (let i = 1; i < n; i++) {
      const x = (r.x + (r.w * i) / n) * s;
      g.beginPath(); g.moveTo(x, r.y * s); g.lineTo(x, (r.y + r.h) * s); g.stroke();
    }
  }

  function canvasPoint(ev) {
    const cv = $('tf-canvas');
    const b = cv.getBoundingClientRect();
    const x = ((ev.clientX - b.left) / b.width) * cv.width / st.scale;
    const y = ((ev.clientY - b.top) / b.height) * cv.height / st.scale;
    return { x: Math.max(0, Math.min(st.work.width, x)), y: Math.max(0, Math.min(st.work.height, y)) };
  }

  function bindCanvas() {
    const cv = $('tf-canvas');
    if (!cv || cv.dataset.bound) return;
    cv.dataset.bound = '1';
    cv.addEventListener('pointerdown', (ev) => {
      if (!st.work) return;
      ev.preventDefault();
      cv.setPointerCapture(ev.pointerId);
      const p = canvasPoint(ev);
      st.drag = p;
      st.sel = { x: p.x, y: p.y, w: 0, h: 0 };
      draw();
    });
    cv.addEventListener('pointermove', (ev) => {
      if (!st.drag) return;
      const p = canvasPoint(ev), a = st.drag;
      st.sel = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) };
      draw();
    });
    const end = () => {
      if (!st.drag) return;
      st.drag = null;
      if (st.sel && (st.sel.w < 10 || st.sel.h < 5)) st.sel = null;
      draw();
      status(st.sel ? 'Riga selezionata. Controlla che le linee arancioni cadano tra un giorno e l’altro, poi premi “Leggi la riga”.' : 'Trascina un rettangolo sulla tua riga.');
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  function status(msg, kind) {
    if (typeof setAssistantStatus === 'function') setAssistantStatus(msg, kind || 'info');
  }

  // Ritaglia una casella, la ingrandisce e la porta in bianco e nero (soglia di Otsu).
  function cellCanvas(i, n) {
    const r = st.sel;
    const cw = r.w / n;
    const insetX = cw * 0.1, insetY = r.h * 0.1;
    const sx = r.x + cw * i + insetX, sy = r.y + insetY, sw = cw - 2 * insetX, sh = r.h - 2 * insetY;
    const target = 72;
    const k = Math.max(1, target / sh);
    const w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k));
    const padPx = 16;
    const c = document.createElement('canvas');
    c.width = w + padPx * 2; c.height = h + padPx * 2;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(st.work, sx, sy, sw, sh, padPx, padPx, w, h);
    const im = g.getImageData(padPx, padPx, w, h), d = im.data;
    const hist = new Array(256).fill(0);
    const gray = new Uint8Array(w * h);
    for (let p = 0, q = 0; p < d.length; p += 4, q++) {
      const v = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
      gray[q] = v; hist[v]++;
    }
    const total = w * h;
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    // Se lo sfondo è scuro e il testo chiaro, inverte.
    let dark = 0; for (let q = 0; q < gray.length; q++) if (gray[q] <= thr) dark++;
    const invert = dark > total / 2;
    let ink = 0;
    for (let p = 0, q = 0; p < d.length; p += 4, q++) {
      let black = gray[q] <= thr; if (invert) black = !black;
      const v = black ? 0 : 255; if (black) ink++;
      d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255;
    }
    g.putImageData(im, padPx, padPx);
    // contrasto troppo basso = casella vuota
    const spread = best / (total * total);
    return { canvas: c, empty: ink / total < 0.015 || spread < 400 };
  }

  async function getWorker(whitelist) {
    await loadShiftScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', () => !!window.Tesseract);
    if (!st.worker) {
      status('Preparo il lettore (la prima volta serve internet)…');
      st.worker = await window.Tesseract.createWorker('eng');
    }
    if (st.workerWL !== whitelist) {
      await st.worker.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: '8' });
      st.workerWL = whitelist;
    }
    return st.worker;
  }

  async function readRow() {
    if (st.busy) return;
    if (!st.work || !st.sel) { status('Carica una foto e seleziona la tua riga.', 'error'); return; }
    const n = nDays();
    const extra = parseMap(loadMap());
    const letters = new Set((codes().join('') + Object.keys(extra).join('')).toUpperCase().replace(/[^A-Z/]/g, ''));
    const wl = [...letters].join('');
    st.busy = true;
    const strip = $('tf-cells');
    if (strip) strip.innerHTML = '';
    try {
      const worker = await getWorker(wl);
      status('Leggo la riga…');
      const cells = [];
      for (let i = 0; i < n; i++) {
        const cell = cellCanvas(i, n);
        cells.push(cell);
        if (strip) { cell.canvas.title = 'Giorno ' + (i + 1); strip.appendChild(cell.canvas); }
      }
      // Ricompone le caselle pulite in una sola riga ben spaziata (senza linee della griglia):
      // l'OCR legge molto meglio una riga di testo che tante lettere isolate.
      const scale = 0.5, gap = 30, P = 16;
      const ih = Math.round((cells[0].canvas.height - 2 * P) * scale);
      const ranges = [];
      let W = gap;
      for (const c of cells) { const iw = Math.max(4, Math.round((c.canvas.width - 2 * P) * scale)); ranges.push([W, W + iw]); W += iw + gap; }
      const line = document.createElement('canvas');
      line.width = W; line.height = ih + 2 * gap;
      const g = line.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, line.width, line.height);
      cells.forEach((c, i) => { if (!c.empty) g.drawImage(c.canvas, P, P, c.canvas.width - 2 * P, c.canvas.height - 2 * P, ranges[i][0], gap, ranges[i][1] - ranges[i][0], ih); });
      await worker.setParameters({ tessedit_pageseg_mode: '7' });
      const res = await worker.recognize(line, {}, { blocks: true });
      const txt = new Array(n).fill('');
      for (const b of res.data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const wd of l.words) for (const sy of wd.symbols) {
        const cx = (sy.bbox.x0 + sy.bbox.x1) / 2;
        const i = ranges.findIndex(([a, z]) => cx >= a - gap / 2 && cx <= z + gap / 2);
        if (i >= 0) txt[i] += sy.text;
      }
      const decode = (t) => { t = String(t || '').toUpperCase().replace(/[^A-Z/]/g, ''); const s = splitRun(t, extra); return toCode(t, extra) || (s && s.length === 1 ? s[0] : null); };
      const out = cells.map((c, i) => c.empty ? '-' : (decode(txt[i]) || '?'));
      // Seconda prova, casella per casella, solo per quelle non riconosciute.
      const unsureIdx = out.map((x, i) => x === '?' ? i : -1).filter(i => i >= 0);
      if (unsureIdx.length) {
        await worker.setParameters({ tessedit_pageseg_mode: '10' });
        for (const i of unsureIdx) {
          const c = cells[i].canvas;
          const small = document.createElement('canvas');
          const iw = ranges[i][1] - ranges[i][0];
          small.width = iw + 80; small.height = ih + 80;
          const sg = small.getContext('2d');
          sg.fillStyle = '#fff'; sg.fillRect(0, 0, small.width, small.height);
          sg.drawImage(c, P, P, c.width - 2 * P, c.height - 2 * P, 40, 40, iw, ih);
          const r = await worker.recognize(small);
          out[i] = decode(r.data.text) || '?';
        }
      }
      await worker.setParameters({ tessedit_pageseg_mode: '8' });
      $('tf-seq').value = out.join(' ');
      const unsure = out.filter(x => x === '?').length;
      status(`Letti ${n} giorni${unsure ? `, ${unsure} da controllare (“?”)` : ''}. Correggi la sequenza se serve, poi premi “Crea l’anteprima”.`, unsure ? 'info' : 'success');
    } catch (e) {
      console.error(e);
      status('Lettura non riuscita. Serve una connessione per il motore OCR; puoi sempre scrivere la sequenza a mano.', 'error');
    } finally {
      st.busy = false;
    }
  }

  function useSequence() {
    const month = $('import-month')?.value || ui.shiftMonth;
    const start = $('tf-start')?.value || 1;
    const { rows, warnings } = parseSequence($('tf-seq')?.value || '', month, start);
    ui.importDraft = rows;
    ui.importErrors = [];
    ui.importDefaultStatus = $('import-default-status')?.value || 'pending';
    renderImportPreview();
    if (!rows.length) { status('Nessun turno nella sequenza. Esempio: M M P N S R R', 'error'); return; }
    status(`${rows.length} turni pronti da verificare${warnings.length ? ' · ' + warnings.join(' · ') : ''}.`, warnings.length ? 'info' : 'success');
    $('shift-import-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- screenshot del calendario mensile (app dei turni) ---------- */
  const WS_KEY = 'uni-turni-settimana-inizio-v1';
  function loadWeekStart() { try { return localStorage.getItem(WS_KEY) === '1' ? 1 : 0; } catch (e) { return 0; } }
  function saveWeekStart(v) { try { localStorage.setItem(WS_KEY, String(v)); } catch (e) { /* ignora */ } }
  // Sigle frequenti delle app turni che non hanno un codice proprio in Uni & Turni.
  const REPG_CODE = SHIFT_LABELS.REPG ? 'REPG' : 'ALTRO';
  const CAL_DEFAULTS = { REPGIORNO: REPG_CODE, REPGIORN: REPG_CODE, REPGI: REPG_CODE, REP: REPG_CODE };
  const MONTHS_IT = { gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, nov: 11, dic: 12 };

  // Trova la griglia: righe-settimana fatte di blocchi colorati allineati su 7 colonne.
  function detectCalendar(src) {
    const k = Math.min(1, 1200 / src.width);
    const W = Math.round(src.width * k), H = Math.round(src.height * k);
    const a = document.createElement('canvas'); a.width = W; a.height = H;
    const ag = a.getContext('2d', { willReadFrequently: true });
    ag.drawImage(src, 0, 0, W, H);
    const d = ag.getImageData(0, 0, W, H).data;
    const cnt = new Map();
    for (let i = 0; i < d.length; i += 4 * 7) { const q = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3); cnt.set(q, (cnt.get(q) || 0) + 1); }
    let bq = 0, bm = 0; for (const [q, v] of cnt) if (v > bm) { bm = v; bq = q; }
    const bg = [(bq >> 10 & 31) * 8 + 4, (bq >> 5 & 31) * 8 + 4, (bq & 31) * 8 + 4];
    const on = (x, y) => { const i = (y * W + x) * 4; return Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) > 18; };
    const runs = []; let s = -1;
    for (let y = 0; y < H; y++) {
      let n = 0; for (let x = 0; x < W; x += 2) if (on(x, y)) n++;
      const act = n / (W / 2) > 0.05;
      if (act && s < 0) s = y; if (!act && s >= 0) { runs.push([s, y]); s = -1; }
    }
    if (s >= 0) runs.push([s, H]);
    const segsOf = (y0, y1) => {
      const segs = []; let x0 = -1;
      for (let x = 0; x < W; x++) {
        let n = 0, t = 0; for (let y = y0; y < y1; y += 3) { t++; if (on(x, y)) n++; }
        const act = n / t > 0.5;
        if (act && x0 < 0) x0 = x; if (!act && x0 >= 0) { if (x - x0 > W * 0.03) segs.push([x0, x]); x0 = -1; }
      }
      if (x0 >= 0 && W - x0 > W * 0.03) segs.push([x0, W]);
      return segs;
    };
    const cand = runs.filter(r => r[1] - r[0] > H * 0.015).map(([y0, y1]) => ({ y0, y1, segs: segsOf(y0, y1) }));
    const tmpl = cand.find(r => r.segs.length === 7);
    if (!tmpl) return null;
    const cols = tmpl.segs.map(([x0, x1]) => ({ x0, x1 }));
    const cw = cols.reduce((t, c) => t + c.x1 - c.x0, 0) / 7, th = tmpl.y1 - tmpl.y0;
    const weeks = cand.filter(r => {
      const h = r.y1 - r.y0;
      if (h < th * 0.75 || h > th * 1.3 || !r.segs.length) return false;
      return r.segs.every(([x0, x1]) => {
        const w = x1 - x0, cx = (x0 + x1) / 2;
        return w > cw * 0.75 && w < cw * 1.25 && cols.some(c => Math.abs((c.x0 + c.x1) / 2 - cx) < cw * 0.3);
      });
    });
    if (weeks.length < 2) return null;
    const gaps = weeks.slice(1).map((w, i) => w.y0 - weeks[i].y0).sort((p, q) => p - q);
    const pitch = gaps[0];
    const inv = 1 / k;
    return {
      cols: cols.map(c => ({ x0: c.x0 * inv, x1: c.x1 * inv })),
      weeks: weeks.map(w => ({ y0: w.y0 * inv, y1: w.y1 * inv, index: Math.round((w.y0 - weeks[0].y0) / pitch), cells: cols.map(c => { let n = 0, t = 0; for (let y = w.y0; y < w.y1; y += 2) for (let x = Math.round(c.x0); x < c.x1; x += 2) { t++; if (on(x, y)) n++; } return n / t > 0.4; }) }))
    };
  }

  // Ritaglia un blocco, testo nero su bianco (Otsu) e colore medio dello sfondo del blocco.
  function blockImage(x, y, w, h, targetH) {
    const sx = x + w * 0.06, sy = y + h * 0.08, sw = w * 0.88, sh = h * 0.84;
    const k = targetH / sh;
    const cw = Math.max(8, Math.round(sw * k)), chh = Math.max(8, Math.round(sh * k));
    const c = document.createElement('canvas'); c.width = cw; c.height = chh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(st.work, sx, sy, sw, sh, 0, 0, cw, chh);
    const im = g.getImageData(0, 0, cw, chh), d = im.data;
    const gray = new Uint8Array(cw * chh), hist = new Array(256).fill(0);
    for (let p = 0, q = 0; p < d.length; p += 4, q++) { const v = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]); gray[q] = v; hist[v]++; }
    const tot = cw * chh; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF; const b = wB * wF * (mB - mF) * (mB - mF); if (b > best) { best = b; thr = t; } }
    let dark = 0; for (const v of gray) if (v <= thr) dark++;
    const inv = dark > tot / 2;
    const col = [0, 0, 0]; let nb = 0;
    for (let p = 0, q = 0; p < d.length; p += 4, q++) {
      let black = gray[q] <= thr; if (inv) black = !black;
      if (!black) { col[0] += d[p]; col[1] += d[p + 1]; col[2] += d[p + 2]; nb++; }
      const v = black ? 0 : 255; d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return { canvas: c, color: col.map(v => Math.round(v / Math.max(1, nb))), empty: best / (tot * tot) < 20 };
  }

  async function detectMonth(worker) {
    const h = Math.round(st.work.height * 0.12);
    const c = document.createElement('canvas'); c.width = st.work.width; c.height = h;
    const g = c.getContext('2d'); g.drawImage(st.work, 0, 0, c.width, h, 0, 0, c.width, h);
    await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '11' });
    st.workerWL = '';
    const r = await worker.recognize(c);
    const m = /(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*[\s,.\/-]+(20\d\d)/i.exec(r.data.text || '');
    return m ? `${m[2]}-${pad(MONTHS_IT[m[1].toLowerCase()])}` : null;
  }

  async function readCalendar(forced) {
    if (st.busy) return;
    if (!st.work) { status('Carica prima lo screenshot del calendario.', 'error'); return; }
    const grid = detectCalendar(st.work);
    if (!grid) {
      status(forced ? 'Non trovo la griglia del calendario. Usa uno screenshot del mese intero, senza zoom.' : 'Sembra una foto del tabellone: trascina un rettangolo sulla tua riga e premi “Leggi”.', forced ? 'error' : 'info');
      if (!forced && $('tf-mode')) $('tf-mode').value = 'row';
      return;
    }
    if ($('tf-mode') && $('tf-mode').value === 'auto') $('tf-mode').value = 'calendar';
    st.busy = true;
    try {
      const extra = { ...CAL_DEFAULTS, ...parseMap(loadMap()) };
      await loadShiftScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', () => !!window.Tesseract);
      if (!st.worker) { status('Preparo il lettore (la prima volta serve internet)…'); st.worker = await window.Tesseract.createWorker('eng'); }
      const worker = st.worker;
      status('Cerco il mese nello screenshot…');
      const found = await detectMonth(worker).catch(() => null);
      const monthEl = $('import-month');
      if (found && monthEl) monthEl.value = found;
      const month = monthEl?.value || ui.shiftMonth;
      const [y, m] = month.split('-').map(Number);
      const ws = Number($('tf-weekstart')?.value ?? loadWeekStart());
      const offset = (new Date(y, m - 1, 1).getDay() - ws + 7) % 7;
      const last = daysIn(month);
      // Blocchi del mese da leggere.
      const blocks = [];
      for (const w of grid.weeks) grid.cols.forEach((c, ci) => {
        const day = 1 - offset + w.index * 7 + ci;
        if (day < 1 || day > last || !w.cells[ci]) return;
        blocks.push({ day, week: w.index, img: blockImage(c.x0, w.y0, c.x1 - c.x0, w.y1 - w.y0, 40), box: [c.x0, w.y0, c.x1 - c.x0, w.y1 - w.y0] });
      });
      const letters = 'MPNSRLFEGIOAT:' + Object.keys(extra).join('').replace(/[^A-Z]/gi, '').toUpperCase();
      const wl = [...new Set(letters)].join('');
      await worker.setParameters({ tessedit_char_whitelist: wl, tessedit_pageseg_mode: '7' });
      st.workerWL = '';
      const gap = 30;
      const weeksIdx = [...new Set(blocks.map(b => b.week))];
      for (const wi of weeksIdx) {
        status(`Leggo la settimana ${wi + 1}…`);
        const row = blocks.filter(b => b.week === wi && !b.img.empty);
        if (!row.length) continue;
        let Wl = gap; const ranges = [];
        for (const b of row) { ranges.push([Wl, Wl + b.img.canvas.width]); Wl += b.img.canvas.width + gap; }
        const line = document.createElement('canvas'); line.width = Wl; line.height = 40 + 2 * gap;
        const lg = line.getContext('2d'); lg.fillStyle = '#fff'; lg.fillRect(0, 0, Wl, line.height);
        row.forEach((b, i) => lg.drawImage(b.img.canvas, ranges[i][0], gap));
        const r = await worker.recognize(line, {}, { blocks: true });
        row.forEach(b => { b.raw = ''; });
        for (const bl of r.data.blocks || []) for (const p of bl.paragraphs) for (const l of p.lines) for (const wd of l.words) for (const sy of wd.symbols) {
          const cx = (sy.bbox.x0 + sy.bbox.x1) / 2;
          const i = ranges.findIndex(([a0, z]) => cx >= a0 - gap / 2 && cx <= z + gap / 2);
          if (i >= 0) row[i].raw += sy.text;
        }
      }
      const decode = (raw) => {
        const t = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
        if (!t) return null;
        if (extra[t]) return extra[t];
        const s = splitRun(t, extra);
        return toCode(t, extra) || (s && s.length === 1 ? s[0] : null);
      };
      blocks.forEach(b => { b.code = b.img.empty ? null : decode(b.raw); });
      // Seconda prova, blocco per blocco (testo su due righe, es. "REP GIORNO").
      const retry = blocks.filter(b => !b.code && !b.img.empty);
      if (retry.length) {
        await worker.setParameters({ tessedit_pageseg_mode: '6' });
        for (const b of retry) {
          const big = blockImage(b.box[0], b.box[1], b.box[2], b.box[3], 80).canvas;
          const c = document.createElement('canvas'); c.width = big.width + 60; c.height = big.height + 60;
          const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(big, 30, 30);
          const r = await worker.recognize(c);
          b.raw = (r.data.text || '').replace(/\s+/g, ' ').trim();
          b.code = decode(b.raw);
        }
      }
      // Controllo col colore: blocchi dello stesso colore hanno quasi sempre la stessa sigla.
      const dist = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));
      for (const b of blocks) {
        if (b.img.empty) continue;
        const near = blocks.filter(o => o !== b && o.code && !o.img.empty && dist(o.img.color, b.img.color) < 30);
        if (!near.length) continue;
        const votes = {}; near.forEach(o => { votes[o.code] = (votes[o.code] || 0) + 1; });
        const [top, n] = Object.entries(votes).sort((p, q) => q[1] - p[1])[0];
        if (!b.code && n / near.length >= 0.75) { b.code = top; b.byColor = true; }
        else if (b.code && b.code !== top && near.length >= 2 && n / near.length >= 0.75) { b.code = top; b.byColor = true; }
      }
      const rows = [], unsure = [];
      for (const b of blocks.sort((p, q) => p.day - q.day)) {
        if (b.img.empty) continue;
        if (!b.code) { unsure.push(b.day); continue; }
        const rawTxt = String(b.raw || '').toUpperCase().replace(/[^A-Z: ]/g, '').replace(/\s+/g, ' ').trim();
        let notes = '';
        if (b.code === 'ALTRO') notes = /REP/.test(rawTxt.replace(/ /g, '')) ? 'Reperibilità giorno (REP GIORNO)' : (rawTxt ? 'Sigla: ' + rawTxt : '');
        else if (/:/.test(rawTxt)) notes = 'Sigla originale: ' + rawTxt.replace(/\s/g, '');
        rows.push({ date: `${y}-${pad(m)}-${pad(b.day)}`, code: b.code, notes, status: null });
      }
      ui.importDraft = rows; ui.importErrors = [];
      ui.importDefaultStatus = $('import-default-status')?.value || 'pending';
      renderImportPreview();
      const monthName = new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
      status(`${monthName}: ${rows.length} turni letti dallo screenshot${unsure.length ? ` · da inserire a mano i giorni ${unsure.join(', ')}` : ''}. ${found ? '' : 'Controlla che il mese di riferimento sia giusto. '}Verifica la vista mese prima di salvare.`, unsure.length ? 'info' : 'success');
      $('shift-import-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.error(e);
      status('Lettura non riuscita. Serve una connessione per il motore OCR la prima volta; riprova o usa la sequenza rapida.', 'error');
    } finally {
      st.busy = false;
    }
  }

  /* ---------- pannello nella finestra "Carica i turni" ---------- */
  function panelHTML() {
    const month = ui.shiftMonth || new Date().toISOString().slice(0, 7);
    const nd = daysIn(month);
    return `
<details class="tf-panel" open id="tf-panel">
  <summary>📷 Da screenshot del calendario, foto del tabellone o sequenza rapida</summary>
  <p class="tf-help"><strong>Screenshot del calendario mensile</strong> (app dei turni): caricalo e la lettura parte da sola. <strong>Foto del tabellone</strong>: trascina un rettangolo solo sulla tua riga e premi “Leggi”.</p>
  <div class="tf-row">
    <div class="field"><label for="tf-mode">Tipo di immagine</label><select id="tf-mode"><option value="auto">Riconosci da solo</option><option value="calendar">Calendario mensile (screenshot)</option><option value="row">Tabellone (una riga)</option></select></div>
    <div class="field"><label for="tf-weekstart">La settimana inizia di</label><select id="tf-weekstart"><option value="0" ${loadWeekStart() === 0 ? 'selected' : ''}>Domenica</option><option value="1" ${loadWeekStart() === 1 ? 'selected' : ''}>Lunedì</option></select></div>
  </div>
  <div class="field"><label for="tf-file">Immagine dei turni</label><input type="file" id="tf-file" accept="image/*"></div>
  <div class="tf-row" id="tf-tools" hidden>
    <button type="button" class="btn sm" data-tf="rotl">⟲ 90°</button>
    <button type="button" class="btn sm" data-tf="rotr">⟳ 90°</button>
    <div class="field"><label for="tf-tilt">Raddrizza (°)</label><input type="range" id="tf-tilt" min="-8" max="8" step="0.5" value="0"></div>
  </div>
  <div class="tf-canvas-wrap" id="tf-wrap" hidden><canvas id="tf-canvas"></canvas></div>
  <div class="tf-row">
    <div class="field"><label for="tf-start">Primo giorno della riga</label><input type="number" id="tf-start" min="1" max="31" value="1"></div>
    <div class="field"><label for="tf-ndays">Giorni nella selezione</label><input type="number" id="tf-ndays" min="1" max="31" value="${nd}"></div>
    <button type="button" class="btn primary" data-tf="read">✦ Leggi</button>
  </div>
  <div class="tf-cells" id="tf-cells"></div>
  <div class="field"><label for="tf-seq">Sequenza turni (un turno per giorno, in ordine)</label>
    <textarea id="tf-seq" rows="2" placeholder="M M P N S R R M P P N S R R …"></textarea>
    <p class="xs muted">Scrivi o correggi le sigle separate da spazi a partire dal “primo giorno”. Usa <strong>-</strong> per un giorno senza turno e <strong>?</strong> per un giorno da inserire dopo. Funziona anche senza foto.</p>
  </div>
  <div class="field"><label for="tf-map">Sigle del tuo reparto (facoltativo)</label>
    <input id="tf-map" value="${esc(loadMap())}" placeholder="es. FE=F, RR=R, MP=M, /=R">
    <p class="xs muted">Se sul tabellone usate sigle diverse, scrivi qui a quale turno dell’app corrispondono. Viene ricordato su questo dispositivo.</p>
  </div>
  <div class="import-actions"><button type="button" class="btn primary" data-tf="use">Crea l’anteprima dalla sequenza</button></div>
</details>`;
  }

  function injectPanel() {
    if (!ui.modal || ui.modal.type !== 'shift-bulk') return;
    const form = $('shift-bulk-form');
    if (!form || $('tf-panel')) return;
    const steps = form.querySelector('.import-grid') || form.firstElementChild;
    steps.insertAdjacentHTML('afterend', panelHTML());
    bindCanvas();
    if (st.work) { $('tf-tools').hidden = false; $('tf-wrap').hidden = false; draw(); }
  }

  /* ---------- griglia mensile di verifica ---------- */
  function renderCalendar() {
    const host = $('shift-import-preview');
    const rows = ui.importDraft || [];
    if (!host || !rows.length) return;
    const old = $('tf-cal'); if (old) old.remove();
    const month = rows[0].date.slice(0, 7);
    if (!rows.every(r => r.date.slice(0, 7) === month)) return;
    const [y, m] = month.split('-').map(Number);
    const first = (new Date(y, m - 1, 1).getDay() + 6) % 7; // lunedì = 0
    const last = daysIn(month);
    const byDay = new Map(rows.map((r, i) => [Number(r.date.slice(8, 10)), i]));
    const opts = (sel) => codes().map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${k}</option>`).join('');
    let cells = ['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(d => `<div class="tf-h">${d}</div>`).join('');
    for (let i = 0; i < first; i++) cells += '<div class="tf-d tf-off"></div>';
    for (let d = 1; d <= last; d++) {
      const i = byDay.get(d);
      cells += i === undefined
        ? `<div class="tf-d tf-empty">${d}</div>`
        : `<div class="tf-d">${d}<select data-tf-row="${i}" aria-label="Turno del ${d}">${opts(rows[i].code)}</select></div>`;
    }
    host.insertAdjacentHTML('afterbegin', `<div id="tf-cal"><strong class="xs">Vista mese — tocca una sigla per correggerla</strong><div class="tf-cal">${cells}</div></div>`);
  }

  /* ---------- aggancio alle funzioni dell'app ---------- */
  const origRenderModal = renderModal;
  renderModal = function () { origRenderModal.apply(this, arguments); injectPanel(); };
  const origPreview = renderImportPreview;
  renderImportPreview = function () { origPreview.apply(this, arguments); renderCalendar(); };

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tf]');
    if (!b) return;
    ev.preventDefault();
    const a = b.dataset.tf;
    if (a === 'read') { const m = $('tf-mode')?.value || 'auto'; if (m === 'row' || (m === 'auto' && st.sel)) readRow(); else readCalendar(true); }
    else if (a === 'use') useSequence();
    else if (a === 'rotl' || a === 'rotr') { st.rot = (st.rot + (a === 'rotr' ? 1 : 3)) % 4; buildWork(); draw(); }
  });

  document.addEventListener('input', (ev) => {
    const id = ev.target.id;
    if (id === 'tf-tilt') { st.tilt = Number(ev.target.value) || 0; buildWork(); draw(); }
    else if (id === 'tf-ndays') draw();
    else if (id === 'tf-map') saveMap(ev.target.value);
  });

  function loadImageFile(f) {
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      st.img = im; st.rot = 0; st.tilt = 0;
      const tilt = $('tf-tilt'); if (tilt) tilt.value = 0;
      buildWork();
      $('tf-tools').hidden = false; $('tf-wrap').hidden = false;
      draw();
      $('tf-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const mode = $('tf-mode')?.value || 'auto';
      if (mode === 'row') { status('Foto caricata. Trascina un rettangolo sulla tua riga, dalla prima all’ultima casella.'); return; }
      readCalendar(mode === 'calendar');
    };
    im.onerror = () => status('Non riesco ad aprire questa immagine. Prova con JPG o PNG (su iPhone: condividi come JPG).', 'error');
    im.src = url;
  }

  // Le immagini caricate dal campo "Foto, screenshot, PDF…" originale passano dal nuovo lettore.
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.id !== 'shift-upload') return;
    const f = t.files?.[0];
    if (!f) return;
    const isImg = String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|bmp|heic)$/i.test(f.name || '');
    if (!isImg) return;
    ev.stopImmediatePropagation();
    injectPanel();
    loadImageFile(f);
  }, true);

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.id === 'tf-weekstart') { saveWeekStart(t.value); return; }
    if (t.id === 'tf-file') {
      const f = t.files?.[0]; if (!f) return;
      loadImageFile(f);
      return;
    }
    if (t.dataset && t.dataset.tfRow !== undefined) {
      const i = Number(t.dataset.tfRow);
      const sel = document.querySelector(`[name="importCode${i}"]`);
      if (sel) sel.value = t.value;
      if (ui.importDraft?.[i]) ui.importDraft[i].code = t.value;
      return;
    }
    const m = /^importCode(\d+)$/.exec(t.name || '');
    if (m) {
      const cal = document.querySelector(`[data-tf-row="${m[1]}"]`);
      if (cal) cal.value = t.value;
      if (ui.importDraft?.[m[1]]) ui.importDraft[m[1]].code = t.value;
    }
  });

  // Se la finestra è già aperta quando lo script si carica.
  injectPanel();

  // Esposto per i test.
  window.__turniFoto = { parseSequence, splitRun, toCode, st, draw, readRow, cellCanvas };
})();
