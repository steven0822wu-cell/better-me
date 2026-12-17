// 📊 Review Bulanan — bagian Habit, To-do, Gym & Target
import { sb } from '../supabase.js';
import { esc } from '../ui.js';
import { fetchAll } from '../db.js';
import { today, addDays, weekStart, parse } from '../date.js';
import { targetsProgress, targetKat } from './target.js';
import { jenisOf, ototOf, OTOT } from './gym.js';

const BULAN_N = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BLN = m => BULAN_N[+m.slice(5, 7) - 1].slice(0, 3);
const shift = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const endOf = m => `${m}-${String(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()).padStart(2, '0')}`;
const lastDayOf = m => endOf(m) < today() ? endOf(m) : today();
const pctS = v => `${Math.round(v)}%`;
const num = n => Number(n).toLocaleString('id-ID', { maximumFractionDigits: 1 });
const fmtKg = n => n >= 1000 ? (n / 1000).toFixed(1).replace('.', ',') + ' ton' : Math.round(n) + ' kg';

export async function loadLife(uid) {
  const since = addDays(today(), -430);
  const q = (fn) => fetchAll(fn).then(r => r.error ? [] : r.data || [], () => []);
  const [habits, hlogs, todos, workouts, wsets, targets, sleep] = await Promise.all([
    sb.from('habits').select('*').eq('user_id', uid).then(r => r.data || [], () => []),
    q(() => sb.from('habit_logs').select('habit_id,tanggal').eq('user_id', uid).gte('tanggal', since)),
    q(() => sb.from('todos').select('id,tanggal,done,prioritas,rutin_id').eq('user_id', uid).gte('tanggal', since)),
    q(() => sb.from('workouts').select('*').eq('user_id', uid).gte('tanggal', since)),
    q(() => sb.from('workout_sets').select('*').eq('user_id', uid)),
    sb.from('targets').select('*').eq('user_id', uid).then(r => r.data || [], () => []),
    q(() => sb.from('sleep_logs').select('malam,tidur_at,bangun_at,kualitas').eq('user_id', uid).gte('malam', since))
  ]);
  const logs = new Map();
  hlogs.forEach(l => { if (!logs.has(l.habit_id)) logs.set(l.habit_id, new Set()); logs.get(l.habit_id).add(l.tanggal); });
  const sets = new Map();
  wsets.forEach(x => { if (!sets.has(x.workout_id)) sets.set(x.workout_id, []); sets.get(x.workout_id).push(x); });
  let tprog = [];
  try { tprog = targets.length ? await targetsProgress(uid, targets) : []; } catch { tprog = targets.map(t => ({ t, pct: 0, pace: null })); }
  return { habits, logs, todos, workouts, sets, targets, tprog, sleep };
}

// ---------- Habit ----------
export function habitMonth(L, m) {
  const end = lastDayOf(m), start = `${m}-01`;
  if (end < start) return null;
  const rows = [];
  for (const h of L.habits) {
    const made = h.created_at.slice(0, 10);
    if (!h.aktif && !(L.logs.get(h.id) || new Set()).size) continue;
    const from = made > start ? made : start;
    if (from > end) continue;
    const set = L.logs.get(h.id) || new Set();
    let due = 0, done = 0;
    if (h.frekuensi === 'harian') {
      for (let d = from; d <= end; d = addDays(d, 1)) { due++; if (set.has(d)) done++; }
    } else {
      // per minggu yang mulai di bulan ini: target tercapai?
      for (let ws = weekStart(from); ws <= end; ws = addDays(ws, 7)) {
        if (ws < weekStart(from)) continue;
        let n = 0; for (let i = 0; i < 7; i++) if (set.has(addDays(ws, i))) n++;
        due += h.target_per_minggu; done += Math.min(n, h.target_per_minggu);
      }
    }
    if (!due) continue;
    rows.push({ h, due, done, pct: done / due * 100 });
  }
  if (!rows.length) return { rows, pct: null, perfect: 0, days: 0 };
  const pct = rows.reduce((s, r) => s + r.done, 0) / rows.reduce((s, r) => s + r.due, 0) * 100;
  // Hari sempurna: semua habit harian tercentang
  const daily = L.habits.filter(h => h.aktif && h.frekuensi === 'harian');
  let perfect = 0, days = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const act = daily.filter(h => h.created_at.slice(0, 10) <= d);
    if (!act.length) continue;
    days++; if (act.every(h => (L.logs.get(h.id) || new Set()).has(d))) perfect++;
  }
  return { rows: rows.sort((a, b) => b.pct - a.pct), pct, perfect, days };
}

export function sleepMonth(L, m) {
  const rows = L.sleep.filter(s => s.malam.startsWith(m) && s.bangun_at);
  if (!rows.length) return null;
  const durs = rows.map(s => (new Date(s.bangun_at) - new Date(s.tidur_at)) / 36e5).filter(h => h > 0 && h < 20);
  const avg = durs.reduce((a, b) => a + b, 0) / (durs.length || 1);
  const q = rows.filter(s => s.kualitas).map(s => s.kualitas);
  return { n: rows.length, avg, q: q.length ? q.reduce((a, b) => a + b, 0) / q.length : null };
}

// ---------- To-do ----------
export function todoMonth(L, m) {
  const end = lastDayOf(m);
  const list = L.todos.filter(t => t.tanggal.startsWith(m) && t.tanggal <= end);
  if (!list.length) return { n: 0 };
  const done = list.filter(t => t.done).length;
  const byPri = [1, 2, 3].map(p => { const l = list.filter(t => t.prioritas === p); return { p, n: l.length, done: l.filter(t => t.done).length }; });
  const rut = list.filter(t => t.rutin_id);
  const missed = list.filter(t => !t.done && t.tanggal < today()).length;
  const perDay = {}; list.forEach(t => { perDay[t.tanggal] = (perDay[t.tanggal] || 0) + (t.done ? 1 : 0); });
  const best = Object.entries(perDay).sort((a, b) => b[1] - a[1])[0];
  return { n: list.length, done, pct: done / list.length * 100, byPri, rut: { n: rut.length, done: rut.filter(t => t.done).length }, missed, best };
}

// ---------- Gym ----------
export function gymMonth(L, m) {
  const end = lastDayOf(m);
  const ws = L.workouts.filter(w => w.tanggal.startsWith(m) && w.tanggal <= end);
  const setsOf = w => L.sets.get(w.id) || [];
  const mins = ws.reduce((s, w) => s + (w.durasi_menit || 0), 0);
  const vol = ws.reduce((s, w) => s + setsOf(w).reduce((v, x) => v + (x.reps || 0) * (Number(x.beban_kg) || 0), 0), 0);
  const km = ws.reduce((s, w) => s + setsOf(w).reduce((v, x) => v + (Number(x.jarak_km) || 0), 0), 0);
  const weeks = Math.max(1, (parse(end) - parse(`${m}-01`)) / 864e5 / 7 + 1 / 7);
  const ot = {};
  ws.forEach(w => {
    const s = new Set((w.otot || []).filter(Boolean));
    if (!s.size) setsOf(w).forEach(x => { const o = ototOf(x.exercise, x.otot); if (o) s.add(o); });
    s.forEach(o => { ot[o] = (ot[o] || 0) + 1; });
  });
  const jenis = {}; ws.forEach(w => { jenis[w.jenis] = (jenis[w.jenis] || 0) + 1; });
  // PR bulan ini: beban terberat sebuah gerakan melebihi semua catatan sebelum bulan ini
  const before = new Map();
  L.workouts.filter(w => w.tanggal < `${m}-01`).forEach(w => setsOf(w).forEach(x => {
    const k = x.exercise.trim().toLowerCase(), kg = Number(x.beban_kg) || 0; if (kg > (before.get(k) || 0)) before.set(k, kg);
  }));
  const prs = new Map();
  ws.forEach(w => setsOf(w).forEach(x => {
    const k = x.exercise.trim().toLowerCase(), kg = Number(x.beban_kg) || 0;
    if (kg && before.has(k) && kg > before.get(k) && kg > (prs.get(k)?.kg || 0)) prs.set(k, { name: x.exercise, kg, old: before.get(k) });
  }));
  return { n: ws.length, mins, vol, km, perWeek: ws.length / weeks, ot, jenis, prs: [...prs.values()] };
}

// ---------- Ringkas untuk skor ----------
export function lifeScore(L, m) {
  const H = habitMonth(L, m), T = todoMonth(L, m), G = gymMonth(L, m);
  const behind = L.tprog.filter(x => x.t.status === 'aktif' && x.pace && x.pace.diff < -10);
  const active = L.tprog.filter(x => x.t.status === 'aktif');
  return [
    H && H.pct != null ? [H.pct >= 70, `Habit ${pctS(H.pct)}`, H.pct >= 70 ? 'Konsisten ≥ 70%' : 'Target: centang ≥ 70% habit'] : [null, 'Habit', 'Belum ada habit'],
    T.n ? [T.pct >= 70, `To-do ${pctS(T.pct)} selesai`, `${T.done}/${T.n} tugas`] : [null, 'To-do', 'Belum ada tugas bulan ini'],
    L.workouts.length ? [G.perWeek >= 2, `Olahraga ${num(G.perWeek)}×/minggu`, G.perWeek >= 2 ? `${G.n} sesi bulan ini` : 'Target: minimal 2× seminggu'] : [null, 'Olahraga', 'Belum ada latihan'],
    active.length ? [!behind.length, behind.length ? `${behind.length} target tertinggal` : 'Target on track', behind.length ? behind.map(x => x.t.judul).slice(0, 2).join(', ') : `${active.length} target aktif`] : [null, 'Target', 'Belum ada target aktif']
  ];
}

export function lifeHighlights(L, m) {
  const out = [], H = habitMonth(L, m), Hp = habitMonth(L, shift(m, -1)), G = gymMonth(L, m), T = todoMonth(L, m);
  if (H?.rows?.length) {
    const top = H.rows[0], low = H.rows[H.rows.length - 1];
    out.push(`✅ Habit terbaik: <b>${esc(top.h.icon || '')} ${esc(top.h.nama)}</b> (${pctS(top.pct)})${low !== top && low.pct < 60 ? ` · perlu perhatian: <b>${esc(low.h.nama)}</b> (${pctS(low.pct)})` : ''}.`);
    if (Hp?.pct != null) out.push(`${H.pct >= Hp.pct ? '📈' : '📉'} Konsistensi habit ${H.pct >= Hp.pct ? 'naik' : 'turun'} dari ${pctS(Hp.pct)} ke <b>${pctS(H.pct)}</b>.`);
  }
  if (G.prs.length) out.push(`🏆 PR baru: ${G.prs.slice(0, 3).map(p => `<b>${esc(p.name)} ${num(p.kg)} kg</b>`).join(', ')}.`);
  if (T.n && T.missed) out.push(`📝 ${T.missed} tugas terlewat bulan ini.`);
  const reached = L.targets.filter(t => t.status === 'tercapai' && String(t.tercapai_at || '').startsWith(m));
  if (reached.length) out.push(`🎯 Target tercapai: ${reached.map(t => `<b>${esc(t.judul)}</b>`).join(', ')} 🎉`);
  return out;
}

// ---------- Tampilan ----------
const bar = (pct, cls = '') => `<div class="progress progress-sm ${cls}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
const delta = (a, b, unit = '') => b == null || a == null ? '' : `<small class="rv-delta ${a >= b ? 'good' : 'bad'}">${a >= b ? '▲' : '▼'} ${num(Math.abs(a - b))}${unit} vs ${BLN(shift(MONTH, -1))}</small>`;
let MONTH = '';

export function lifeHtml(L, m) {
  MONTH = m;
  const H = habitMonth(L, m), Hp = habitMonth(L, shift(m, -1));
  const S = sleepMonth(L, m);
  const T = todoMonth(L, m), Tp = todoMonth(L, shift(m, -1));
  const G = gymMonth(L, m), Gp = gymMonth(L, shift(m, -1));
  const maxOt = Math.max(1, ...Object.values(G.ot));
  const reached = L.targets.filter(t => t.status === 'tercapai' && String(t.tercapai_at || '').startsWith(m));
  const active = L.tprog.filter(x => x.t.status === 'aktif').sort((a, b) => (a.pace?.diff ?? 0) - (b.pace?.diff ?? 0));
  const PRI = { 1: '🔥 Penting', 2: '• Normal', 3: '☁️ Santai' };
  const tile = (i, l, v, d, sub) => `<div class="card tile"><span class="tile-icon">${i}</span><span class="tile-label">${l}</span><span class="tile-value">${v} ${d || ''}</span>${sub ? `<small class="muted">${sub}</small>` : ''}</div>`;

  return `
    <h2 class="rv-sec" id="rv-habit">✅ Habit</h2>
    ${H && H.rows.length ? `
      <div class="grid fn-sum rv-tiles">
        ${tile('✅', 'Konsistensi', pctS(H.pct), Hp?.pct != null ? delta(H.pct, Hp.pct, '%') : '', `${H.rows.reduce((s, r) => s + r.done, 0)} dari ${H.rows.reduce((s, r) => s + r.due, 0)} centang`)}
        ${tile('🌟', 'Hari sempurna', `${H.perfect} hari`, '', H.days ? `semua habit harian tercentang (${H.days} hari)` : '')}
        ${S ? tile('😴', 'Rata-rata tidur', `${num(S.avg)} jam`, '', `${S.n} malam tercatat${S.q ? ` · kualitas ${num(S.q)}/5` : ''}`) : ''}
      </div>
      <section class="card"><h3>Per habit</h3>
        <ul class="rv-buds">${H.rows.map(r => `
          <li class="${r.pct < 50 ? 'over' : r.pct < 70 ? 'near' : ''}"><div class="rv-cat-top"><span>${esc(r.h.icon || '✅')} ${esc(r.h.nama)}</span>
            <small class="muted">${r.done}/${r.due}${r.h.frekuensi === 'mingguan' ? ` · target ${r.h.target_per_minggu}×/minggu` : ''}</small><b>${pctS(r.pct)}</b></div>${bar(r.pct)}</li>`).join('')}</ul>
      </section>` : '<section class="card"><p class="muted">Belum ada habit untuk bulan ini.</p></section>'}

    <h2 class="rv-sec" id="rv-todo">📝 To-do</h2>
    ${T.n ? `
      <div class="grid fn-sum rv-tiles">
        ${tile('☑️', 'Tugas selesai', `${T.done}/${T.n}`, Tp.n ? delta(T.pct, Tp.pct, '%') : '', `${pctS(T.pct)} selesai`)}
        ${tile('⏰', 'Terlewat', T.missed, '', 'tidak dicentang sampai lewat tanggalnya')}
        ${T.rut.n ? tile('🔁', 'Rutinitas', `${T.rut.done}/${T.rut.n}`, '', `${pctS(T.rut.done / T.rut.n * 100)} rutinitas dikerjakan`) : ''}
        ${T.best ? tile('⚡', 'Hari paling produktif', `${parse(T.best[0]).getDate()} ${BLN(m)}`, '', `${T.best[1]} tugas selesai`) : ''}
      </div>
      <section class="card"><h3>Per prioritas</h3>
        <ul class="rv-buds">${T.byPri.filter(x => x.n).map(x => `
          <li><div class="rv-cat-top"><span>${PRI[x.p]}</span><small class="muted">${x.done}/${x.n}</small><b>${pctS(x.done / x.n * 100)}</b></div>${bar(x.done / x.n * 100)}</li>`).join('')}</ul>
      </section>` : '<section class="card"><p class="muted">Belum ada tugas di bulan ini.</p></section>'}

    <h2 class="rv-sec" id="rv-gym">🏋️ Gym & olahraga</h2>
    ${G.n || Gp.n ? `
      <div class="grid fn-sum rv-tiles">
        ${tile('📅', 'Sesi', G.n, Gp.n ? delta(G.n, Gp.n) : '', `rata-rata ${num(G.perWeek)}× per minggu`)}
        ${tile('⏱️', 'Total waktu', `${Math.floor(G.mins / 60)}j ${G.mins % 60}m`, Gp.mins ? delta(G.mins, Gp.mins, ' mnt') : '', '')}
        ${tile('🏋️', 'Volume angkat', fmtKg(G.vol), '', Gp.vol ? `${BLN(shift(m, -1))}: ${fmtKg(Gp.vol)}` : 'reps × beban')}
        ${G.km ? tile('📏', 'Jarak', `${num(G.km)} km`, '', 'lari / jalan / sepeda / renang') : tile('🏆', 'PR baru', G.prs.length, '', 'rekor beban terlampaui')}
      </div>
      <div class="rv-cols">
        <section class="card"><h3>Otot yang dilatih <small class="muted">(jumlah sesi)</small></h3>
          ${Object.keys(G.ot).length ? `<ul class="rv-cats">${OTOT.map(o => `
            <li class="${G.ot[o.id] ? '' : 'rv-zero'}"><div class="rv-cat-top"><span>${o.icon} ${o.id}</span><b>${G.ot[o.id] || 0}×</b></div>
              <div class="rv-bar2"><i class="now" style="width:${(G.ot[o.id] || 0) / maxOt * 100}%"></i></div></li>`).join('')}</ul>
            ${OTOT.filter(o => !G.ot[o.id]).length ? `<p class="muted small">Belum dilatih bulan ini: ${OTOT.filter(o => !G.ot[o.id]).map(o => o.id).join(', ')}</p>` : ''}`
            : '<p class="muted">Belum ada sesi Gym dengan otot tercatat.</p>'}
        </section>
        <section class="card"><h3>Jenis olahraga</h3>
          ${Object.keys(G.jenis).length ? `<ul class="rv-top">${Object.entries(G.jenis).sort((a, b) => b[1] - a[1]).map(([j, n]) => `<li><span>${jenisOf(j).icon} ${esc(j)}</span><b>${n} sesi</b></li>`).join('')}</ul>` : '<p class="muted">–</p>'}
          ${G.prs.length ? `<h3 class="rv-mt">🏆 Rekor baru</h3><ul class="rv-top">${G.prs.map(p => `<li><span>${esc(p.name)}</span><b>${num(p.old)} → ${num(p.kg)} kg</b></li>`).join('')}</ul>` : ''}
        </section>
      </div>` : '<section class="card"><p class="muted">Belum ada latihan tercatat.</p></section>'}

    <h2 class="rv-sec" id="rv-target">🎯 Target</h2>
    ${active.length || reached.length ? `
      <section class="card">
        ${reached.length ? `<p class="rv-reached">🎉 Tercapai bulan ini: ${reached.map(t => `<b>${esc(t.icon || '🎯')} ${esc(t.judul)}</b>`).join(', ')}</p>` : ''}
        ${active.length ? `<ul class="rv-buds">${active.map(x => {
          const st = !x.pace ? ['', 'tanpa deadline'] : x.pace.diff >= 0 ? ['', `on track · ${x.pace.left} hari lagi`] : x.pace.diff >= -10 ? ['near', `sedikit tertinggal · ${x.pace.left} hari lagi`] : ['over', `tertinggal ${Math.round(-x.pace.diff)}% · ${x.pace.left} hari lagi`];
          return `<li class="${st[0]}"><div class="rv-cat-top"><span>${esc(x.t.icon || '🎯')} ${esc(x.t.judul)} <small class="muted">· ${esc(targetKat(x.t))}</small></span>
            <small class="muted">${st[1]}</small><b>${Math.round(x.pct)}%</b></div>${bar(x.pct)}
            ${x.pace ? `<div class="rv-pace" style="left:${Math.min(100, x.pace.expected)}%" title="Seharusnya ${Math.round(x.pace.expected)}%"></div>` : ''}</li>`; }).join('')}</ul>
          <p class="muted small">Garis tipis = posisi yang seharusnya sudah dicapai saat ini. Progres dihitung per hari ini.</p>` : ''}
      </section>` : '<section class="card"><p class="muted">Belum ada target. Buat di halaman Target.</p></section>'}`;
}
