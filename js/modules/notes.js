// Note & Journal — catatan penting, hasil belajar, jurnal harian & mingguan
import { sb } from '../supabase.js';
import { state, assertCanEdit } from '../state.js';
import { toast, esc, modal } from '../ui.js';
import { sticker, persona } from '../fx.js';
import { fetchAll } from '../db.js';
import { today, addDays, weekStart, fmtShort, fmtLong, parse } from '../date.js';

export const TIPE = {
  catatan:  { icon: '📝', label: 'Catatan' },
  checklist:{ icon: '☑️', label: 'Checklist' },
  belajar:  { icon: '📚', label: 'Hasil belajar' },
  harian:   { icon: '📔', label: 'Jurnal harian' },
  mingguan: { icon: '🗓️', label: 'Jurnal mingguan' },
  review:   { icon: '📊', label: 'Review bulanan' }
};
const MOOD = ['😞', '😕', '😐', '🙂', '😄'];
const MOOD_LBL = ['Berat', 'Kurang', 'Biasa', 'Baik', 'Luar biasa'];

// Kerangka isi — dipakai saat catatan baru masih kosong
const TEMPLATE = {
  harian: '## Yang aku syukuri hari ini\n- \n\n## Yang berjalan baik\n- \n\n## Yang bisa diperbaiki\n- \n\n## Rencana besok\n- ',
  mingguan: '## Pencapaian minggu ini\n- \n\n## Tantangan\n- \n\n## Pelajaran\n- \n\n## Fokus minggu depan\n- ',
  checklist: '- [ ] ',
  belajar: '## Topik\n\n\n## Poin penting\n- \n\n## Yang masih bingung\n- \n\n## Sumber\n- '
};

let el, notes = [], tab = 'all', q = '', tagFilter = '';
const isJournal = t => t === 'harian' || t === 'mingguan';
const weekLabel = d => { const e = addDays(d, 6); return `${fmtShort(d)} – ${fmtShort(e)}${e.slice(0, 4) !== today().slice(0, 4) ? ' ' + e.slice(0, 4) : ''}`; };
const dateLabel = n => n.tipe === 'mingguan' ? 'Minggu ' + weekLabel(n.tanggal)
  : fmtShort(n.tanggal) + (n.tanggal.slice(0, 4) !== today().slice(0, 4) ? ' ' + n.tanggal.slice(0, 4) : '');
const titleOf = n => n.judul || (n.tipe === 'harian' ? 'Jurnal ' + fmtLong(n.tanggal)
  : n.tipe === 'mingguan' ? 'Jurnal minggu ' + weekLabel(n.tanggal) : 'Tanpa judul');

// ---------- Markdown ringan: ## judul, - poin, [ ] checklist, **tebal**, *miring*, link ----------
function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
export function renderMd(src) {
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const lines = String(src || '').split('\n');
  for (let ln = 0; ln < lines.length; ln++) {
    const raw = lines[ln];
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { close(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); }
    else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) {
      if (list !== 'ul class="md-check"') { close(); out.push('<ul class="md-check">'); list = 'ul class="md-check"'; }
      if (m[2].trim() || m[1] !== ' ') out.push(`<li class="${m[1] === ' ' ? '' : 'done'}" data-ln="${ln}"><span class="md-box">${m[1] === ' ' ? '' : '✓'}</span><span>${inline(m[2])}</span></li>`);
    }
    else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } if (m[1].trim()) out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!line.trim()) { close(); out.push('<div class="md-gap"></div>'); }
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('').replace(/<ul class="md-check"><\/ul class="md-check">/g, '').replace(/<\/ul class="md-check">/g, '</ul>');
}
// Progres checklist: { done, total }
export function checkStat(src) {
  const items = String(src || '').split('\n').map(l => l.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/)).filter(m => m && (m[2].trim() || m[1] !== ' '));
  return { done: items.filter(m => m[1] !== ' ').length, total: items.length, items };
}
// Teks polos untuk cuplikan kartu (tanpa baris kerangka kosong)
const plain = s => String(s || '').split('\n')
  .map(l => l.replace(/^#{1,3}\s+/, '').replace(/^\s*[-*•]\s+(\[.\]\s*)?/, '').replace(/\*\*|`/g, '').trim())
  .filter(Boolean).join(' · ');
const filled = n => (n.isi || '').split('\n').some(l => l.trim() && !/^#{1,3}\s/.test(l) && !/^\s*[-*•]\s*$/.test(l));

// ---------- Halaman ----------
export default {
  async render(root) {
    el = root;
    el.innerHTML = `
      <header class="page-head">
        <div>
          <p class="eyebrow">Note & Journal</p>
          <h1 class="page-title">Catatan & Jurnal</h1>
        </div>
        <div class="date-nav nt-quick" data-edit>
          <button class="btn btn-ghost" data-new="harian">📔 Jurnal hari ini</button>
          <button class="btn btn-ghost" data-new="mingguan">🗓️ Jurnal minggu ini</button>
          <button class="btn" data-new="catatan">＋ Catatan</button>
        </div>
      </header>
      <div class="grid fn-sum" id="nt-sum"></div>
      <div class="nt-bar">
        <div class="tg-kats" id="nt-tabs"></div>
        <label class="nt-search">🔍<input id="nt-q" type="search" placeholder="Cari judul, isi, #tag…" data-allow-ro></label>
      </div>
      <div id="nt-tag"></div>
      <div class="nt-grid" id="nt-list"></div>`;
    el.querySelectorAll('[data-new]').forEach(b => b.onclick = () => quickNew(b.dataset.new));
    const qi = el.querySelector('#nt-q');
    qi.value = q;
    qi.oninput = () => { q = qi.value.trim().toLowerCase(); drawList(); };
    el.querySelector('#nt-list').onclick = e => {
      const tag = e.target.closest('[data-tag]');
      if (tag) { e.stopPropagation(); tagFilter = tag.dataset.tag; return draw(); }
      const c = e.target.closest('[data-nid]'); if (c) openView(notes.find(n => n.id === c.dataset.nid));
    };
    el.querySelector('#nt-tag').onclick = e => { if (e.target.closest('[data-clear]')) { tagFilter = ''; draw(); } };
    await load();
  }
};

async function load() {
  const { data, error } = await fetchAll(() => sb.from('notes').select('*').eq('user_id', state.viewing.id).order('tanggal', { ascending: false }));
  if (!el.isConnected) return;
  if (error) {
    const miss = /notes|schema cache|does not exist/i.test(error.message);
    el.querySelector('#nt-list').innerHTML = `<p class="muted">${miss ? '⚠️ Jalankan dulu <b>12_note_journal.sql</b> di Supabase.' : 'Gagal memuat: ' + esc(error.message)}</p>`;
    return;
  }
  notes = data || [];
  draw();
}

function streak() {
  const days = new Set(notes.filter(n => n.tipe === 'harian' && filled(n)).map(n => n.tanggal));
  let d = days.has(today()) ? today() : addDays(today(), -1), s = 0;
  while (days.has(d)) { s++; d = addDays(d, -1); }
  return { s, todayDone: days.has(today()) };
}

function draw() { drawSummary(); drawTabs(); drawList(); }

function drawSummary() {
  const st = streak(), ym = today().slice(0, 7);
  const monthJ = notes.filter(n => isJournal(n.tipe) && n.tanggal.startsWith(ym)).length;
  const moods = notes.filter(n => n.tipe === 'harian' && n.mood && n.tanggal >= addDays(today(), -6)).map(n => n.mood);
  const avg = moods.length ? moods.reduce((a, b) => a + b, 0) / moods.length : 0;
  el.querySelector('#nt-sum').innerHTML = [
    ['🔥', 'Streak jurnal harian', st.s ? `${st.s} hari` : '–', st.todayDone ? '<small class="amt-in">✓ hari ini sudah</small>' : '<small class="muted">hari ini belum</small>'],
    ['📔', 'Jurnal bulan ini', monthJ, ''],
    ['🙂', 'Mood 7 hari', avg ? MOOD[Math.round(avg) - 1] : '–', avg ? `<small class="muted">${MOOD_LBL[Math.round(avg) - 1]} · ${moods.length} jurnal</small>` : ''],
    ['📚', 'Total catatan', notes.length, `<small class="muted">${notes.filter(n => n.tipe === 'belajar').length} hasil belajar</small>`]
  ].map(([i, l, v, x], k) => `<div class="card tile" style="animation-delay:${k * 60}ms"><span class="tile-icon">${i}</span>
      <span class="tile-label">${l}</span><span class="tile-value">${v}</span>${x}</div>`).join('');
}

function drawTabs() {
  const box = el.querySelector('#nt-tabs');
  const cnt = t => notes.filter(n => t === 'all' || n.tipe === t).length;
  box.innerHTML = [['all', '', 'Semua'], ...Object.entries(TIPE).map(([k, v]) => [k, v.icon, v.label])]
    .map(([k, i, l]) => `<button class="tg-kat ${tab === k ? 'active' : ''}" data-t="${k}">${i} ${l} <b>${cnt(k)}</b></button>`).join('');
  box.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { tab = b.dataset.t; drawTabs(); drawList(); });
}

function match(n) {
  if (tab !== 'all' && n.tipe !== tab) return false;
  if (tagFilter && !(n.tags || []).includes(tagFilter)) return false;
  if (!q) return true;
  const qq = q.replace(/^#/, '');
  return titleOf(n).toLowerCase().includes(qq) || (n.isi || '').toLowerCase().includes(qq) || (n.tags || []).some(t => t.includes(qq));
}

function card(n, i) {
  const t = TIPE[n.tipe] || TIPE.catatan;
  const snip = plain(n.isi);
  const cs = checkStat(n.isi);
  const body = `<ul class="nt-cl">${cs.items.slice(0, 5).map(m => `<li class="${m[1] !== ' ' ? 'done' : ''}"><span class="md-box">${m[1] !== ' ' ? '✓' : ''}</span>${esc(m[2])}</li>`).join('')}
       ${cs.total > 5 ? `<li class="muted">+${cs.total - 5} lagi</li>` : ''}</ul>`;
  return `
    <article class="card nt-card t-${n.tipe} ${n.pinned ? 'pinned' : ''}" data-nid="${n.id}" style="animation-delay:${Math.min(i, 12) * 40}ms" tabindex="0">
      <header class="nt-meta">
        <span>${t.icon} ${t.label}</span>
        <span>${n.pinned ? '📌 ' : ''}${n.rahasia ? '🔒 ' : ''}${dateLabel(n)}</span>
      </header>
      <h3 class="nt-title">${n.mood ? `<span class="nt-mood" title="${MOOD_LBL[n.mood - 1]}">${MOOD[n.mood - 1]}</span>` : ''}${esc(titleOf(n))}</h3>
      ${n.tipe === 'checklist' && cs.total ? body : n.tipe === 'checklist' ? '<p class="nt-snip muted">Belum ada isi.</p>' : snip ? `<p class="nt-snip">${esc(snip.slice(0, 260))}</p>` : '<p class="nt-snip muted">Belum ada isi.</p>'}
      ${cs.total ? `<div class="nt-prog"><i style="width:${cs.done / cs.total * 100}%"></i></div><span class="nt-progl muted small">☑️ ${cs.done}/${cs.total} selesai</span>` : ''}
      ${(n.tags || []).length ? `<div class="nt-tags">${n.tags.map(g => `<button class="nt-tag" data-tag="${esc(g)}">#${esc(g)}</button>`).join('')}</div>` : ''}
    </article>`;
}

function drawList() {
  const box = el.querySelector('#nt-list');
  el.querySelector('#nt-tag').innerHTML = tagFilter
    ? `<p class="nt-filter">Tag <b>#${esc(tagFilter)}</b> <button class="link-btn" data-clear>✕ hapus filter</button></p>` : '';
  const list = notes.filter(match).sort((a, b) =>
    (b.pinned - a.pinned) || b.tanggal.localeCompare(a.tanggal) || String(b.updated_at).localeCompare(String(a.updated_at)));
  if (!list.length) {
    box.innerHTML = `<div class="empty"><div class="empty-icon">${persona().mascot}</div><p class="muted">${
      notes.length ? 'Tidak ada yang cocok.' : state.readOnly ? 'Belum ada catatan.' : 'Belum ada catatan. Mulai dari <b>📔 Jurnal hari ini</b> atau <b>＋ Catatan</b>.'}</p></div>`;
    return;
  }
  // Kelompok per bulan
  let cur = '', i = 0, html = '';
  for (const n of list) {
    const key = n.pinned ? 'pin' : n.tanggal.slice(0, 7);
    if (key !== cur) {
      cur = key;
      html += `<h3 class="nt-group">${key === 'pin' ? '📌 Disematkan' : parse(n.tanggal + '').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}</h3>`;
    }
    html += card(n, i++);
  }
  box.innerHTML = html;
}

// ---------- Baca ----------
function openView(n) {
  if (!n) return;
  const t = TIPE[n.tipe] || TIPE.catatan;
  const m = modal({ title: `${t.icon} ${titleOf(n)}` });
  m.el.querySelector('.modal').classList.add('modal-wide');
  m.body.innerHTML = `
    <p class="muted small nt-vmeta">${t.label} · ${n.tipe === 'mingguan' ? 'Minggu ' + weekLabel(n.tanggal) : fmtLong(n.tanggal)}
      ${n.mood ? ` · Mood ${MOOD[n.mood - 1]} ${MOOD_LBL[n.mood - 1]}` : ''}${n.rahasia ? ' · 🔒 Rahasia' : ''}</p>
    <div class="md">${renderMd(n.isi) || '<p class="muted">Belum ada isi.</p>'}</div>
    ${(n.tags || []).length ? `<div class="nt-tags">${n.tags.map(g => `<span class="nt-tag">#${esc(g)}</span>`).join('')}</div>` : ''}
    <div class="form-actions" data-edit>
      <button class="btn btn-sm" data-a="edit">✏️ Edit</button>
      <button class="btn btn-ghost btn-sm" data-a="pin">${n.pinned ? '📌 Lepas sematan' : '📌 Sematkan'}</button>
      <button class="btn btn-ghost btn-sm" data-a="copy">📋 Salin teks</button>
      <button class="btn btn-ghost btn-sm danger-text" data-a="del">🗑️ Hapus</button>
    </div>
    ${n.updated_at && !isNaN(new Date(n.updated_at)) ? `<p class="muted small">Terakhir diubah ${new Date(n.updated_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>` : ''}`;
  const md = m.body.querySelector('.md');
  if (!state.readOnly) md.classList.add('md-live');
  md.onclick = async e => {
    const li = e.target.closest('li[data-ln]'); if (!li || state.readOnly || e.target.closest('a')) return;
    const lines = n.isi.split('\n'), ln = +li.dataset.ln;
    lines[ln] = lines[ln].replace(/\[( |x|X)\]/, (_, c) => c === ' ' ? '[x]' : '[ ]');
    const isi = lines.join('\n');
    li.classList.toggle('done'); li.querySelector('.md-box').textContent = li.classList.contains('done') ? '✓' : '';
    const { data, error } = await sb.from('notes').update({ isi }).eq('id', n.id).select().single();
    if (error) { li.classList.toggle('done'); li.querySelector('.md-box').textContent = li.classList.contains('done') ? '✓' : ''; return toast('Gagal menyimpan: ' + error.message, 'error'); }
    Object.assign(n, data); draw();
    const cs = checkStat(isi);
    if (cs.total && cs.done === cs.total && li.classList.contains('done')) sticker('🎉 Semua beres!');
  };
  m.body.querySelector('[data-a=edit]').onclick = () => { m.close(); openEditor(n); };
  m.body.querySelector('[data-a=copy]').onclick = () => navigator.clipboard?.writeText(`${titleOf(n)}\n\n${n.isi}`).then(() => toast('Teks disalin'));
  m.body.querySelector('[data-a=pin]').onclick = async () => {
    try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
    const { data, error } = await sb.from('notes').update({ pinned: !n.pinned }).eq('id', n.id).select().single();
    if (error) return toast(error.message, 'error');
    Object.assign(n, data); m.close(); draw();
  };
  const del = m.body.querySelector('[data-a=del]');
  del.onclick = async () => {
    if (del.dataset.c !== '1') { del.dataset.c = '1'; del.textContent = 'Yakin hapus?'; return; }
    try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
    const { error } = await sb.from('notes').delete().eq('id', n.id);
    if (error) return toast(error.message, 'error');
    notes = notes.filter(x => x.id !== n.id); m.close(); draw(); toast('Catatan dihapus');
  };
}

// ---------- Tulis / edit ----------
function quickNew(tipe) {
  if (tipe === 'harian') {
    const ex = notes.find(n => n.tipe === 'harian' && n.tanggal === today());
    return openEditor(ex || { tipe, tanggal: today() });
  }
  if (tipe === 'mingguan') {
    const w = weekStart(today());
    const ex = notes.find(n => n.tipe === 'mingguan' && n.tanggal === w);
    return openEditor(ex || { tipe, tanggal: w });
  }
  openEditor({ tipe: ['belajar', 'checklist'].includes(tab) ? tab : 'catatan', tanggal: today() });
}

const draftKey = n => `bm_note_draft_${state.me.id}_${n.id || 'new-' + n.tipe}`;
const loadDraft = n => { try { return JSON.parse(localStorage.getItem(draftKey(n)) || 'null'); } catch { return null; } };
const saveDraft = (n, d) => { try { localStorage.setItem(draftKey(n), JSON.stringify(d)); } catch { /* penuh/diblok */ } };
const dropDraft = n => { try { localStorage.removeItem(draftKey(n)); } catch { /* abaikan */ } };

function openEditor(n) {
  try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
  const edit = !!n.id;
  const draft = loadDraft(n);
  let v = { tipe: n.tipe || 'catatan', judul: n.judul || '', isi: n.isi ?? '', tanggal: n.tanggal || today(),
    mood: n.mood || null, tags: (n.tags || []).join(', '), rahasia: !!n.rahasia };
  if (draft && draft.isi !== v.isi) v = { ...v, ...draft };
  if (!edit && !v.isi && TEMPLATE[v.tipe]) v.isi = TEMPLATE[v.tipe];

  const m = modal({ title: edit ? '✏️ Edit catatan' : `${TIPE[v.tipe].icon} ${TIPE[v.tipe].label} baru` });
  m.el.querySelector('.modal').classList.add('modal-wide');
  const render = () => {
    m.body.innerHTML = `
      <form class="nt-form" autocomplete="off">
        <div class="nt-types">${Object.entries(TIPE).filter(([k]) => k !== 'review' || v.tipe === 'review').map(([k, t]) => `
          <label class="chip"><input type="radio" name="tipe" value="${k}" ${v.tipe === k ? 'checked' : ''}><span>${t.icon} ${t.label}</span></label>`).join('')}</div>
        <div class="row">
          <label class="grow">Judul <small class="muted">${isJournal(v.tipe) ? '(opsional)' : ''}</small>
            <input name="judul" maxlength="150" value="${esc(v.judul)}" placeholder="${isJournal(v.tipe) ? 'Otomatis: Jurnal + tanggal' : v.tipe === 'belajar' ? 'Contoh: Kosakata HSK 3 bab 5' : v.tipe === 'checklist' ? 'Contoh: Belanja bulanan, Persiapan ujian' : 'Judul catatan'}"></label>
          <label>${v.tipe === 'mingguan' ? 'Minggu mulai (Senin)' : 'Tanggal'}<input type="date" name="tanggal" value="${v.tanggal}" required></label>
        </div>
        ${isJournal(v.tipe) ? `<div class="nt-moods"><span class="muted small">Mood:</span>${MOOD.map((e, i) => `
          <button type="button" class="nt-moodbtn ${v.mood === i + 1 ? 'active' : ''}" data-mood="${i + 1}" title="${MOOD_LBL[i]}">${e}</button>`).join('')}</div>` : ''}
        <div class="nt-edit-wrap">
          <div class="nt-tools">
            <button type="button" data-md="## " title="Sub-judul">H</button>
            <button type="button" data-md="- " title="Poin">•</button>
            <button type="button" data-md="- [ ] " title="Checklist">☐</button>
            <button type="button" data-wrap="**" title="Tebal"><b>B</b></button>
            <button type="button" data-preview class="nt-prev-btn">👁 Pratinjau</button>
          </div>
          <textarea name="isi" rows="14" placeholder="Tulis di sini…">${esc(v.isi)}</textarea>
          <div class="md nt-preview" hidden></div>
        </div>
        <div class="row">
          <label class="grow">Tag <small class="muted">(pisahkan koma)</small><input name="tags" value="${esc(v.tags)}" placeholder="mandarin, bisnis, ide"></label>
        </div>
        <label class="switch"><span>🔒 Rahasia<br><span class="muted small">Hanya kamu yang bisa membaca — tidak terlihat saat dipantau, termasuk oleh admin</span></span>
          <input type="checkbox" name="rahasia" ${v.rahasia ? 'checked' : ''}></label>
        <div class="form-actions">
          <button class="btn" type="submit">💾 Simpan</button>
          <span class="muted small">Ctrl + Enter untuk simpan · draf tersimpan otomatis</span>
        </div>
      </form>`;
    wire();
  };
  const read = f => ({ tipe: f.querySelector('[name=tipe]:checked').value, judul: f.judul.value, isi: f.isi.value,
    tanggal: f.tanggal.value, mood: v.mood, tags: f.tags.value, rahasia: f.rahasia.checked });
  function wire() {
    const f = m.body.querySelector('form'), ta = f.isi;
    const store = () => { v = read(f); saveDraft(n, v); };
    f.querySelectorAll('[name=tipe]').forEach(r => r.onchange = () => {
      const old = v.tipe; v = read(f);
      if (!v.isi.trim() || v.isi === TEMPLATE[old]) v.isi = TEMPLATE[v.tipe] || '';
      if (v.tipe === 'mingguan') v.tanggal = weekStart(v.tanggal);
      if (!isJournal(v.tipe)) v.mood = null;
      render();
    });
    f.tanggal.onchange = () => { if (f.querySelector('[name=tipe]:checked').value === 'mingguan') f.tanggal.value = weekStart(f.tanggal.value); store(); };
    f.querySelectorAll('[data-mood]').forEach(b => b.onclick = () => {
      v.mood = v.mood === +b.dataset.mood ? null : +b.dataset.mood;
      f.querySelectorAll('[data-mood]').forEach(x => x.classList.toggle('active', +x.dataset.mood === v.mood)); store();
    });
    // tombol format
    f.querySelectorAll('[data-md]').forEach(b => b.onclick = () => {
      const s = ta.selectionStart, ls = ta.value.lastIndexOf('\n', s - 1) + 1;
      ta.setRangeText(b.dataset.md, ls, ls, 'end'); ta.focus(); store();
    });
    f.querySelector('[data-wrap]').onclick = () => {
      const a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b) || 'teks';
      ta.setRangeText(`**${sel}**`, a, b, 'select'); ta.focus(); store();
    };
    const pv = f.querySelector('.nt-preview'), pb = f.querySelector('[data-preview]');
    pb.onclick = () => {
      const on = pv.hidden; pv.hidden = !on; ta.hidden = on;
      pb.textContent = on ? '✏️ Tulis' : '👁 Pratinjau';
      if (on) pv.innerHTML = renderMd(ta.value) || '<p class="muted">Kosong.</p>';
    };
    // Enter di baris poin → lanjut poin baru
    ta.onkeydown = e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); return; }
      if (e.key !== 'Enter' || e.shiftKey) return;
      const s = ta.selectionStart, ls = ta.value.lastIndexOf('\n', s - 1) + 1, line = ta.value.slice(ls, s);
      const mm = line.match(/^(\s*)([-*•] \[[ xX]\] |[-*•] |(\d+)[.)] )/);
      if (!mm) return;
      e.preventDefault();
      if (line.trim() === mm[2].trim()) { ta.setRangeText('', ls, s, 'end'); store(); return; }   // poin kosong → keluar dari daftar
      const next = mm[3] ? `${+mm[3] + 1}. ` : mm[2].replace(/\[[xX]\]/, '[ ]');
      ta.setRangeText('\n' + mm[1] + next, s, ta.selectionEnd, 'end'); store();
    };
    f.oninput = store;
    f.onsubmit = async e => {
      e.preventDefault();
      v = read(f);
      const row = {
        tipe: v.tipe, judul: v.judul.trim(), isi: v.isi.replace(/\s+$/, ''), tanggal: v.tanggal,
        mood: isJournal(v.tipe) ? v.mood : null,
        tags: [...new Set(v.tags.split(',').map(t => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))].slice(0, 12),
        rahasia: v.rahasia
      };
      if (!row.judul && !isJournal(row.tipe)) return toast('Isi judulnya dulu', 'error');
      if (!plain(row.isi) && !row.judul) return toast('Catatannya masih kosong', 'error');
      const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      const res = edit ? await sb.from('notes').update(row).eq('id', n.id).select().single()
                       : await sb.from('notes').insert(row).select().single();
      btn.disabled = false;
      if (res.error) return toast('Gagal menyimpan: ' + (/notes|schema cache/i.test(res.error.message) ? 'jalankan dulu 12_note_journal.sql' : res.error.message), 'error');
      dropDraft(n);
      if (edit) Object.assign(n, res.data); else notes.unshift(res.data);
      m.close(); draw();
      if (!edit && row.tipe === 'harian' && row.tanggal === today()) {
        const s = streak().s; sticker(s > 1 ? `🔥 Streak jurnal ${s} hari!` : '📔 Jurnal hari ini tercatat!');
      } else sticker(edit ? '✨ Tersimpan' : '📝 Tercatat!');
    };
    (edit || isJournal(v.tipe) ? ta : f.judul).focus();
  }
  render();
  if (draft && draft.isi !== (n.isi ?? '')) toast('Draf yang belum disimpan dipulihkan', 'ok', { duration: 3000 });
}
