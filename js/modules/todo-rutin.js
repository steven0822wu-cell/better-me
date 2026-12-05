// 🔁 To-do berulang — rutinitas mingguan (hari tertentu) & bulanan (tanggal tertentu).
// Tugasnya dibuat otomatis di To-do pada hari/tanggal yang ditetapkan, tanpa input ulang.
import { sb } from '../supabase.js';
import { state, assertCanEdit } from '../state.js';
import { toast, esc, modal } from '../ui.js';
import { sticker } from '../fx.js';
import { today, addDays, fmtShort, parse } from '../date.js';

const PRI = { 1: '🔥 Penting', 2: '• Normal', 3: '☁️ Santai' };
const HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const AKHIR = 32;

let rules = [], ruleErr = null, loadedFor = null;
const ensured = new Set();          // "ruleId|tanggal" yang sudah dipastikan ada di sesi ini

const dow = d => (parse(d).getDay() + 6) % 7 + 1;                     // 1=Senin … 7=Minggu
const lastDay = d => new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();

// Apakah aturan r jatuh pada tanggal d?
export function matches(r, d) {
  const start = r.mulai || String(r.created_at || '').slice(0, 10);
  if (r.aktif === false || (/^\d{4}-\d\d-\d\d$/.test(start) && d < start) || (r.skip || []).includes(d)) return false;
  if (r.tipe === 'mingguan') return (r.hari || []).includes(dow(d));
  const day = +d.slice(8, 10), last = lastDay(d);
  return (r.tgl || []).some(t => t === day || (day === last && (t === AKHIR || t > last)));
}

export function describe(r) {
  if (r.tipe === 'mingguan') {
    const h = [...r.hari].sort((a, b) => a - b);
    return h.length === 7 ? 'Setiap hari' : 'Tiap ' + h.map(x => HARI[x - 1]).join(', ');
  }
  const t = [...r.tgl].sort((a, b) => a - b);
  return 'Tiap tgl ' + t.map(x => x === AKHIR ? 'terakhir' : x).join(', ');
}

function nextDate(r) {
  for (let i = 0, d = today(); i < 400; i++, d = addDays(d, 1)) if (matches(r, d)) return d;
  return null;
}

export async function loadRules(uid) {
  if (loadedFor === uid) return rules;
  const { data, error } = await sb.from('todo_rutin').select('*').eq('user_id', uid).order('created_at');
  ruleErr = error; rules = error ? [] : data || []; loadedFor = uid;
  return rules;
}

// Buat tugas dari rutinitas untuk rentang tanggal (hanya untuk akun sendiri)
export async function ensureRange(uid, from, to, extra = []) {
  await loadRules(uid);
  if (ruleErr || state.readOnly || uid !== state.me.id || !rules.length) return 0;
  const dates = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  extra.forEach(d => { if (!dates.includes(d)) dates.push(d); });
  const want = [];
  for (const r of rules) for (const d of dates)
    if (!ensured.has(r.id + '|' + d) && matches(r, d)) want.push({ r, d });
  if (!want.length) return 0;

  const ids = [...new Set(want.map(w => w.r.id))];
  const { data: have, error } = await sb.from('todos').select('rutin_id,rutin_tgl').in('rutin_id', ids)
    .gte('rutin_tgl', dates.reduce((a, b) => a < b ? a : b)).lte('rutin_tgl', dates.reduce((a, b) => a > b ? a : b));
  if (error) return 0;
  const exist = new Set((have || []).map(h => h.rutin_id + '|' + h.rutin_tgl));
  const rows = want.filter(w => !exist.has(w.r.id + '|' + w.d))
    .map(w => ({ judul: w.r.judul, prioritas: w.r.prioritas, tanggal: w.d, rutin_id: w.r.id, rutin_tgl: w.d }));
  want.forEach(w => ensured.add(w.r.id + '|' + w.d));
  if (!rows.length) return 0;
  const res = await sb.from('todos').insert(rows);
  if (res.error) {   // bentrok (dibuat bersamaan di perangkat lain) → masukkan satu per satu, abaikan yang sudah ada
    for (const row of rows) await sb.from('todos').insert(row);
  }
  return rows.length;
}

// Tugas rutin dihapus untuk satu tanggal → catat supaya tidak dibuat ulang
export async function skipDate(rutinId, d) {
  const r = rules.find(x => x.id === rutinId);
  if (!r || !d) return;
  const skip = [...new Set([...(r.skip || []), d])].filter(x => x >= addDays(today(), -60)).sort();
  const { error } = await sb.from('todo_rutin').update({ skip }).eq('id', r.id);
  if (!error) r.skip = skip;
}

// Hapus tugas rutin yang belum dikerjakan mulai hari ini (dipakai saat aturan diubah / dijeda / dihapus)
async function clearFuture(id) {
  await sb.from('todos').delete().eq('rutin_id', id).eq('done', false).gte('rutin_tgl', today());
  [...ensured].filter(k => k.startsWith(id + '|')).forEach(k => ensured.delete(k));
}

// ---------- Panel daftar rutinitas ----------
export function renderPanel(box, onChange) {
  const draw = () => {
    if (ruleErr) {
      box.innerHTML = /todo_rutin|schema cache|does not exist/i.test(ruleErr.message)
        ? `<section class="card rt-card"><h2>🔁 To-do berulang</h2><p class="muted">⚠️ Jalankan dulu <b>15_todo_berulang.sql</b> di Supabase.</p></section>` : '';
      return;
    }
    const list = [...rules].sort((a, b) => ((b.aktif !== false) - (a.aktif !== false)) || a.tipe.localeCompare(b.tipe) || a.judul.localeCompare(b.judul));
    box.innerHTML = `
      <section class="card rt-card">
        <header class="sched-head">
          <div><h2>🔁 To-do berulang</h2>
            <p class="muted small">Rutinitas mingguan & bulanan — otomatis muncul di To-do pada hari/tanggalnya.</p></div>
          <button class="btn btn-sm" data-rt="new" data-edit>＋ Rutinitas</button>
        </header>
        ${list.length ? `<ul class="rt-list">${list.map(r => {
          const on = r.aktif !== false, nx = on ? nextDate(r) : null;
          return `
          <li class="rt-item ${on ? '' : 'off'}" data-rid="${r.id}">
            <span class="rt-ic">${r.tipe === 'mingguan' ? '📆' : '🗓️'}</span>
            <div class="rt-info">
              <b>${esc(r.judul)}</b>
              <span class="muted small">${r.tipe === 'mingguan' ? 'Mingguan' : 'Bulanan'} · ${describe(r)} · ${PRI[r.prioritas]}</span>
              <span class="small ${on ? '' : 'muted'}">${on ? (nx ? `Berikutnya: ${nx === today() ? '<b>hari ini</b>' : fmtShort(nx)}` : '') : '⏸ Dijeda'}</span>
            </div>
            <div class="rt-act" data-edit>
              <button class="icon-btn sm" data-rt="pause" title="${on ? 'Jeda' : 'Aktifkan lagi'}">${on ? '⏸' : '▶️'}</button>
              <button class="icon-btn sm" data-rt="edit" title="Edit">✏️</button>
              <button class="icon-btn sm" data-rt="del" title="Hapus">🗑️</button>
            </div>
          </li>`; }).join('')}</ul>`
        : `<p class="muted rt-empty">${state.readOnly ? 'Belum ada rutinitas.' : 'Belum ada. Contoh: <b>Bayar listrik</b> tiap tgl 5, <b>Bersih-bersih rumah</b> tiap Sabtu.'}</p>`}
      </section>`;
    box.querySelectorAll('[data-rt]').forEach(b => b.onclick = () => act(b));
  };

  async function act(b) {
    try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
    const a = b.dataset.rt, r = rules.find(x => x.id === b.closest('[data-rid]')?.dataset.rid);
    if (a === 'new') return openForm(null);
    if (a === 'edit') return openForm(r);
    if (a === 'pause') {
      const nv = r.aktif === false;
      const { error } = await sb.from('todo_rutin').update({ aktif: nv }).eq('id', r.id);
      if (error) return toast(error.message, 'error');
      r.aktif = nv;
      if (!r.aktif) await clearFuture(r.id);
      toast(r.aktif ? `▶️ "${r.judul}" aktif lagi` : `⏸ "${r.judul}" dijeda`);
      draw(); onChange();
    }
    if (a === 'del') {
      if (b.dataset.c !== '1') { b.dataset.c = '1'; b.textContent = 'Yakin?'; b.classList.add('danger'); return; }
      await clearFuture(r.id);
      const { error } = await sb.from('todo_rutin').delete().eq('id', r.id);
      if (error) return toast(error.message, 'error');
      rules = rules.filter(x => x !== r);
      toast(`Rutinitas "${r.judul}" dihapus — tugas yang sudah selesai tetap tersimpan`);
      draw(); onChange();
    }
  }

  function openForm(r) {
    let v = r ? { ...r, hari: [...r.hari], tgl: [...r.tgl] } : { judul: '', prioritas: 2, tipe: 'mingguan', hari: [dow(today())], tgl: [+today().slice(8, 10)] };
    const m = modal({ title: r ? '✏️ Edit rutinitas' : '🔁 Rutinitas baru' });
    const render = () => {
      m.body.innerHTML = `
        <form class="rt-form" autocomplete="off">
          <label>Tugas<input name="judul" maxlength="200" required value="${esc(v.judul)}" placeholder="Contoh: Bayar listrik, Cuci mobil, Review keuangan"></label>
          <div class="seg rt-tipe">
            <button type="button" data-tipe="mingguan" class="${v.tipe === 'mingguan' ? 'active' : ''}">📆 Mingguan</button>
            <button type="button" data-tipe="bulanan" class="${v.tipe === 'bulanan' ? 'active' : ''}">🗓️ Bulanan</button>
          </div>
          ${v.tipe === 'mingguan' ? `
            <div><span class="rt-lbl">Setiap hari apa? <small class="muted">(boleh lebih dari satu)</small></span>
              <div class="rt-days">${HARI.map((h, i) => `<button type="button" class="rt-day ${v.hari.includes(i + 1) ? 'on' : ''}" data-h="${i + 1}">${h}</button>`).join('')}</div>
              <p class="rt-quick"><button type="button" class="link-btn" data-hq="12345">Sen–Jum</button> · <button type="button" class="link-btn" data-hq="67">Sab–Min</button> · <button type="button" class="link-btn" data-hq="1234567">Setiap hari</button></p>
            </div>` : `
            <div><span class="rt-lbl">Setiap tanggal berapa? <small class="muted">(boleh lebih dari satu)</small></span>
              <div class="rt-dates">${Array.from({ length: 31 }, (_, i) => i + 1).map(d => `<button type="button" class="rt-date ${v.tgl.includes(d) ? 'on' : ''}" data-t="${d}">${d}</button>`).join('')}
                <button type="button" class="rt-date rt-last ${v.tgl.includes(AKHIR) ? 'on' : ''}" data-t="${AKHIR}">Terakhir</button></div>
              <p class="muted small">Tanggal 29–31 di bulan yang lebih pendek otomatis pindah ke tanggal terakhir bulan itu.</p>
            </div>`}
          <div><span class="rt-lbl">Prioritas</span>
            <div class="pri-pick">${[1, 2, 3].map(p => `<label class="pri-opt pri-${p}"><input type="radio" name="pri" value="${p}" ${v.prioritas === p ? 'checked' : ''}><span>${PRI[p]}</span></label>`).join('')}</div></div>
          <p class="rt-prev muted small" id="rt-prev"></p>
          <div class="form-actions"><button class="btn" type="submit">${r ? '💾 Simpan' : '🔁 Buat rutinitas'}</button></div>
        </form>`;
      const f = m.body.querySelector('form');
      const sync = () => { v.judul = f.judul.value; v.prioritas = +f.querySelector('[name=pri]:checked').value; };
      const prev = () => {
        const tmp = { ...v, aktif: true, mulai: today(), skip: [] }, out = [];
        for (let i = 0, d = today(); i < 120 && out.length < 4; i++, d = addDays(d, 1)) if (matches(tmp, d)) out.push(d === today() ? 'hari ini' : fmtShort(d));
        f.querySelector('#rt-prev').innerHTML = out.length ? `Akan muncul: <b>${out.join(', ')}</b>…` : 'Pilih minimal satu hari/tanggal.';
      };
      f.querySelectorAll('[data-tipe]').forEach(b => b.onclick = () => { sync(); v.tipe = b.dataset.tipe; render(); });
      f.querySelectorAll('[data-h]').forEach(b => b.onclick = () => {
        const h = +b.dataset.h; v.hari = v.hari.includes(h) ? v.hari.filter(x => x !== h) : [...v.hari, h]; b.classList.toggle('on'); prev();
      });
      f.querySelectorAll('[data-hq]').forEach(b => b.onclick = () => { sync(); v.hari = [...b.dataset.hq].map(Number); render(); });
      f.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
        const t = +b.dataset.t; v.tgl = v.tgl.includes(t) ? v.tgl.filter(x => x !== t) : [...v.tgl, t]; b.classList.toggle('on'); prev();
      });
      prev();
      f.judul.focus();
      f.onsubmit = async e => {
        e.preventDefault(); sync();
        const row = { judul: v.judul.trim(), prioritas: v.prioritas, tipe: v.tipe,
          hari: v.tipe === 'mingguan' ? [...v.hari].sort((a, b) => a - b) : [],
          tgl: v.tipe === 'bulanan' ? [...v.tgl].sort((a, b) => a - b) : [] };
        if (!row.judul) return toast('Isi nama tugasnya dulu', 'error');
        if (!(row.tipe === 'mingguan' ? row.hari : row.tgl).length) return toast('Pilih minimal satu hari/tanggal', 'error');
        const btn = f.querySelector('[type=submit]'); btn.disabled = true;
        let res;
        if (r) {
          await clearFuture(r.id);
          res = await sb.from('todo_rutin').update(row).eq('id', r.id).select().single();
        } else res = await sb.from('todo_rutin').insert(row).select().single();
        btn.disabled = false;
        if (res.error) return toast('Gagal menyimpan: ' + (/todo_rutin|schema cache/i.test(res.error.message) ? 'jalankan dulu 15_todo_berulang.sql' : res.error.message), 'error');
        if (r) Object.assign(r, res.data); else rules.push({ aktif: true, mulai: today(), skip: [], ...res.data });
        m.close(); draw(); onChange();
        sticker(r ? '🔁 Rutinitas diperbarui' : '🔁 Rutinitas dibuat!');
      };
    };
    render();
  }

  draw();
  return { redraw: draw };
}

export function resetRules() { loadedFor = null; }
