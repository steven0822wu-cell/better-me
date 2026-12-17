// 📊 Review Bulanan — Financial & Investment, otomatis dari data yang sudah ada
import { sb } from '../supabase.js';
import { state, assertCanEdit } from '../state.js';
import { toast, esc } from '../ui.js';
import { sticker } from '../fx.js';
import { fetchAll } from '../db.js';
import { money, getUsdIdr, getCryptoPrices } from '../currency.js';
import { today, addDays, parse } from '../date.js';
import { balanceOf } from './finance.js';
import { position, JENIS } from './invest.js';
import { saveSnapshot } from './snapshot.js';
import { loadLife, lifeHtml, lifeScore, lifeHighlights, habitMonth, todoMonth, gymMonth, sleepMonth } from './review-life.js';
import { groupedBars, donut, ring, lineChart, hBars, PAL, C_IN, C_OUT, C_INV, C_KAS, shortN } from './review-charts.js';
import { OTOT } from './gym.js';

const BULAN_N = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BULAN = m => `${BULAN_N[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const BLN = m => BULAN_N[+m.slice(5, 7) - 1].slice(0, 3);
const shift = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const endOf = m => `${m}-${String(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()).padStart(2, '0')}`;
const fmt = n => money(n, state.me?.currency_view);
const sfmt = n => (n >= 0 ? '+' : '−') + fmt(Math.abs(n));
const pct = (a, b) => b ? (a - b) / Math.abs(b) * 100 : null;
const pctS = v => v == null ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0).replace('.', ',')}%`;
const isAdj = t => Number(t.unit) === 0 && String(t.catatan || '').startsWith('⚖️');

let el, month = today().slice(0, 7), D = null, note = null, prevNote = null, V = null;

export default {
  async render(root) {
    el = root;
    el.innerHTML = `
      <header class="page-head">
        <div><p class="eyebrow">Financial & Investment</p><h1 class="page-title">Review Bulanan</h1></div>
        <div class="date-nav">
          <button class="icon-btn" id="rv-prev" aria-label="Bulan sebelumnya">‹</button>
          <span class="rv-month" id="rv-month"></span>
          <button class="icon-btn" id="rv-next" aria-label="Bulan berikutnya">›</button>
          <button class="btn" id="rv-info">🖨️ Infografis PDF</button>
        </div>
      </header>
      <div id="rv-body"><p class="muted">Menyiapkan review…</p></div>`;
    el.querySelector('#rv-prev').onclick = () => go(shift(month, -1));
    el.querySelector('#rv-next').onclick = () => go(shift(month, 1));
    el.querySelector('#rv-info').onclick = () => V ? openInfographic() : toast('Tunggu sebentar, data masih dimuat…');
    D = null;
    await load();
  }
};

function go(m) { if (m > today().slice(0, 7)) return; month = m; draw(); loadNotes(); }

// ---------- Ambil data (sekali), hitung per bulan di memori ----------
async function load() {
  const uid = state.viewing.id;
  const lifeP = loadLife(uid).catch(e => { console.warn(e); return null; });
  const [acc, cat, tx, bud, inv, it, ip, snap, rate] = await Promise.all([
    sb.from('accounts').select('*').eq('user_id', uid),
    sb.from('fin_categories').select('*').eq('user_id', uid),
    fetchAll(() => sb.from('transactions').select('*').eq('user_id', uid).order('tanggal')),
    fetchAll(() => sb.from('budgets').select('*').eq('user_id', uid)),
    sb.from('investments').select('*').eq('user_id', uid),
    fetchAll(() => sb.from('invest_txns').select('*').eq('user_id', uid)),
    fetchAll(() => sb.from('invest_prices').select('*').eq('user_id', uid)),
    sb.from('review_snapshots').select('tanggal,invest,modal,aset').eq('user_id', uid).order('tanggal'),
    getUsdIdr()
  ]);
  if (!el.isConnected) return;
  const err = [acc, cat, tx, inv].find(r => r.error);
  if (err) { el.querySelector('#rv-body').innerHTML = `<p class="muted">Gagal memuat: ${esc(err.error.message)}</p>`; return; }
  const group = rows => { const m = new Map(); (rows || []).forEach(x => { if (!m.has(x.investment_id)) m.set(x.investment_id, []); m.get(x.investment_id).push(x); }); return m; };
  D = { acc: acc.data || [], cat: cat.data || [], tx: tx.data || [], bud: bud.data || [], inv: inv.data || [],
    it: group(it.data), ip: group(ip.data), snaps: snap.error ? [] : snap.data || [], snapErr: snap.error, rate, live: {} };
  D.L = await lifeP;
  if (!el.isConnected) return;
  // Harga crypto live untuk nilai "sekarang"
  const ids = [...new Set(D.inv.filter(a => a.jenis === 'crypto' && a.symbol).map(a => a.symbol))];
  if (ids.length) { try { D.live = await getCryptoPrices(ids); } catch { D.live = {}; } }
  if (!el.isConnected) return;
  const nowRows = D.inv.map(a => ({ a, p: position(a, D.it.get(a.id), D.ip.get(a.id), D.live, D.rate) }));
  if (!ids.length || Object.keys(D.live).length) saveSnapshot(nowRows).then(() => {}, () => {});
  draw();
  loadNotes();
}

// ---------- Hitungan ----------
const catName = id => { const c = D.cat.find(x => x.id === id); return c ? `${c.icon || ''} ${c.nama}`.trim() : 'Tanpa kategori'; };

function finOf(m) {
  const rows = D.tx.filter(t => t.tanggal.startsWith(m) && t.tipe !== 'transfer');
  const inc = rows.filter(t => t.tipe === 'in').reduce((s, t) => s + +t.jumlah_idr, 0);
  const out = rows.filter(t => t.tipe === 'out').reduce((s, t) => s + +t.jumlah_idr, 0);
  const byCat = new Map();
  rows.filter(t => t.tipe === 'out').forEach(t => byCat.set(t.category_id || '-', (byCat.get(t.category_id || '-') || 0) + +t.jumlah_idr));
  const incCat = new Map();
  rows.filter(t => t.tipe === 'in').forEach(t => incCat.set(t.category_id || '-', (incCat.get(t.category_id || '-') || 0) + +t.jumlah_idr));
  const all = D.tx.filter(t => t.tanggal.startsWith(m));
  const inv = all.filter(t => t.tipe === 'invest').reduce((s, t) => s + +t.jumlah_idr, 0);
  const tarik = all.filter(t => t.tipe === 'tarik').reduce((s, t) => s + +t.jumlah_idr, 0);
  return { rows, inc, out, net: inc - out, rate: inc ? (inc - out) / inc * 100 : null, byCat, incCat, inv, tarik };
}
const kasAt = d => D.acc.reduce((s, a) => s + balanceOf(a, D.tx.filter(t => t.tanggal <= d)), 0);

// Nilai portofolio pada tanggal d: live (hari ini) → snapshot di bulan itu → perkiraan dari transaksi & harga tercatat
function investAt(d) {
  const t = today();
  if (d >= t) {
    const rows = D.inv.map(a => ({ a, p: position(a, D.it.get(a.id), D.ip.get(a.id), D.live, D.rate) }));
    return { value: rows.reduce((s, r) => s + r.p.valueIdr, 0), cost: rows.reduce((s, r) => s + r.p.costIdr, 0),
      aset: Object.fromEntries(rows.map(r => [r.a.id, r.p.valueIdr])), src: 'live' };
  }
  const snap = [...D.snaps].reverse().find(s => s.tanggal <= d && s.tanggal >= `${d.slice(0, 7)}-01`);
  if (snap) return { value: +snap.invest, cost: +snap.modal, aset: snap.aset || {}, src: 'snapshot', tgl: snap.tanggal };
  const rows = D.inv.map(a => {
    const tx = (D.it.get(a.id) || []).filter(x => x.tanggal <= d), pr = (D.ip.get(a.id) || []).filter(x => x.tanggal <= d);
    return { a, p: position(a, tx, pr, {}, D.rate) };
  });
  return { value: rows.reduce((s, r) => s + r.p.valueIdr, 0), cost: rows.reduce((s, r) => s + r.p.costIdr, 0),
    aset: Object.fromEntries(rows.map(r => [r.a.id, r.p.valueIdr])), src: 'est' };
}

function investMonth(m) {
  const s = addDays(`${m}-01`, -1), e = endOf(m) < today() ? endOf(m) : today();
  const A = investAt(s), B = investAt(e);
  const fx = a => a.currency === 'IDR' ? 1 : D.rate;
  let beli = 0, jual = 0; const flowA = {}, realA = {};
  for (const a of D.inv) {
    const tx = (D.it.get(a.id) || []).filter(t => t.tanggal.startsWith(m) && !isAdj(t));
    for (const t of tx) {
      const v = (+t.unit * +t.harga) * fx(a), fee = (+t.fee || 0) * fx(a);
      if (t.tipe === 'beli') { beli += v + fee; flowA[a.id] = (flowA[a.id] || 0) + v + fee; }
      else { jual += v - fee; flowA[a.id] = (flowA[a.id] || 0) - (v - fee); }
    }
    const all = D.it.get(a.id) || [];
    const r1 = position(a, all.filter(t => t.tanggal <= e), [], {}, D.rate).realizedIdr;
    const r0 = position(a, all.filter(t => t.tanggal <= s), [], {}, D.rate).realizedIdr;
    if (Math.abs(r1 - r0) > 0.5) realA[a.id] = r1 - r0;
  }
  const net = beli - jual, change = B.value - A.value - net;
  const base = A.value + Math.max(net, 0) / 2;
  const per = D.inv.map(a => {
    const vs = +(A.aset[a.id] || 0), ve = +(B.aset[a.id] || 0), f = flowA[a.id] || 0;
    const ch = ve - vs - f;
    return { a, vs, ve, flow: f, ch, pct: vs + Math.max(f, 0) > 0 ? ch / (vs + Math.max(f, 0)) * 100 : null };
  }).filter(x => x.vs || x.ve || x.flow);
  const alloc = {};
  D.inv.forEach(a => { const v = +(B.aset[a.id] || 0); if (v > 0) alloc[a.jenis] = (alloc[a.jenis] || 0) + v; });
  return { A, B, beli, jual, net, change, ret: base > 0 ? change / base * 100 : null,
    realized: Object.values(realA).reduce((x, y) => x + y, 0), per, alloc, est: A.src === 'est' || B.src === 'est' };
}

// ---------- Tampilan ----------
function draw() {
  el.querySelector('#rv-month').textContent = BULAN(month);
  el.querySelector('#rv-next').disabled = month >= today().slice(0, 7);
  if (!D) return;
  const F = finOf(month), P = finOf(shift(month, -1));
  const prev3 = [1, 2, 3].map(k => finOf(shift(month, -k))).filter(x => x.rows.length);
  const avgOut = prev3.length ? prev3.reduce((s, x) => s + x.out, 0) / prev3.length : null;
  const avgInc = prev3.length ? prev3.reduce((s, x) => s + x.inc, 0) / prev3.length : null;
  const I = investMonth(month);
  const eNow = endOf(month) < today() ? endOf(month) : today(), sPrev = addDays(`${month}-01`, -1);
  const kasE = kasAt(eNow), kasS = kasAt(sPrev);
  const nwE = kasE + I.B.value, nwS = kasS + I.A.value;
  const running = month === today().slice(0, 7);

  // Budget
  const buds = D.bud.filter(b => b.bulan === month).map(b => {
    const used = F.byCat.get(b.category_id) || 0;
    return { b, used, pct: +b.limit_idr ? used / +b.limit_idr * 100 : 0 };
  }).sort((x, y) => y.pct - x.pct);
  const over = buds.filter(x => x.pct > 100);

  // Kategori pengeluaran vs bulan lalu
  const catIds = [...new Set([...F.byCat.keys(), ...P.byCat.keys()])];
  const cats = catIds.map(id => ({ id, now: F.byCat.get(id) || 0, prev: P.byCat.get(id) || 0 }))
    .filter(c => c.now || c.prev).sort((x, y) => y.now - x.now);
  const maxCat = Math.max(1, ...cats.map(c => Math.max(c.now, c.prev)));

  // Skor
  const score = [
    F.inc ? [F.rate >= 20, `Savings rate ${pctS(F.rate).replace('+', '')}`, F.rate >= 20 ? 'Menabung ≥ 20% dari pemasukan' : 'Target: tabung minimal 20% pemasukan'] : [null, 'Savings rate', 'Belum ada pemasukan tercatat'],
    buds.length ? [!over.length, over.length ? `${over.length} budget jebol` : 'Budget aman', over.length ? over.map(x => catName(x.b.category_id)).join(', ') : `${buds.length} kategori sesuai rencana`] : [null, 'Budget', 'Belum ada budget bulan ini'],
    D.inv.length || F.inv ? [I.beli > 0 || F.inv > 0, I.beli > 0 || F.inv > 0 ? 'Investasi rutin jalan' : 'Belum investasi bulan ini',
      I.beli > 0 || F.inv > 0 ? [F.inv ? `Top up ${fmt(F.inv)}` : '', I.beli ? `beli aset ${fmt(I.beli)}` : ''].filter(Boolean).join(' · ') : 'Sisihkan sebagian untuk investasi'] : [null, 'Investasi', 'Belum ada aset investasi'],
    avgOut != null ? [F.out <= avgOut, F.out <= avgOut ? 'Pengeluaran terkendali' : 'Pengeluaran di atas rata-rata', `Rata-rata 3 bulan ${fmt(avgOut)}`] : [null, 'Pengeluaran', 'Butuh data 3 bulan sebelumnya'],
    [nwE >= nwS, nwE >= nwS ? 'Net worth naik' : 'Net worth turun', `${sfmt(nwE - nwS)} dari akhir bulan lalu`]
  ];
  if (D.L) score.push(...lifeScore(D.L, month));
  const scored = score.filter(s => s[0] !== null), okN = scored.filter(s => s[0]).length;

  // Sorotan otomatis
  const hl = [];
  if (F.inc && F.rate != null) hl.push(F.rate >= 20 ? `💪 Kamu menabung <b>${pctS(F.rate).replace('+', '')}</b> dari pemasukan (${fmt(F.net)}).` : F.net >= 0 ? `🪙 Sisa ${fmt(F.net)} (${pctS(F.rate).replace('+', '')} dari pemasukan) — masih di bawah target 20%.` : `⚠️ Pengeluaran melebihi pemasukan sebesar <b>${fmt(-F.net)}</b>.`);
  cats.filter(c => c.prev && c.now - c.prev >= 100000 && pct(c.now, c.prev) >= 20).slice(0, 2)
    .forEach(c => hl.push(`📈 <b>${esc(catName(c.id))}</b> naik ${pctS(pct(c.now, c.prev))} (${sfmt(c.now - c.prev)}) dibanding ${BLN(shift(month, -1))}.`));
  cats.filter(c => c.prev && c.prev - c.now >= 100000 && pct(c.now, c.prev) <= -20).slice(0, 1)
    .forEach(c => hl.push(`📉 <b>${esc(catName(c.id))}</b> turun ${pctS(pct(c.now, c.prev)).replace('−', '')} (hemat ${fmt(c.prev - c.now)}).`));
  over.slice(0, 2).forEach(x => hl.push(`🚨 Budget <b>${esc(catName(x.b.category_id))}</b> terpakai ${Math.round(x.pct)}% (lebih ${fmt(x.used - +x.b.limit_idr)}).`));
  if (F.inv || F.tarik) hl.push(`📈 ${F.inv ? `<b>${fmt(F.inv)}</b> dipindah ke investasi` : ''}${F.inv && F.tarik ? ', ' : ''}${F.tarik ? `${fmt(F.tarik)} ditarik dari investasi` : ''} — tidak dihitung sebagai pengeluaran/pemasukan.`);
  if (D.inv.length && (I.A.value || I.B.value)) hl.push(`${I.change >= 0 ? '🚀' : '🌧️'} Portofolio ${I.change >= 0 ? 'naik' : 'turun'} <b>${fmt(Math.abs(I.change))}</b> karena harga${I.ret != null ? ` (${pctS(I.ret)})` : ''}${I.net > 0 ? `, ditambah setoran ${fmt(I.net)}` : ''}.`);

  if (D.L) hl.push(...lifeHighlights(D.L, month));

  // ----- Keuangan × Investasi -----
  const invRate = F.inc ? F.inv / F.inc * 100 : null;
  const netInv = F.inv - F.tarik;
  const shareInv = nwE ? I.B.value / nwE * 100 : 0;
  const byJ = {};
  I.per.forEach(x => { const j = x.a.jenis, o = byJ[j] ||= { vs: 0, ve: 0, flow: 0, ch: 0 }; o.vs += x.vs; o.ve += x.ve; o.flow += x.flow; o.ch += x.ch; });
  const jRows = Object.entries(byJ).map(([j, o]) => ({ j, ...o, pct: o.vs + Math.max(o.flow, 0) > 0 ? o.ch / (o.vs + Math.max(o.flow, 0)) * 100 : null })).sort((a, b) => b.ve - a.ve);
  const dailyOut = F.out / Math.max(1, +(eNow.slice(8, 10)));
  const links = [];
  if (F.inc) links.push(`💸 Dari pemasukan ${fmt(F.inc)}, <b>${pctS(invRate).replace('+', '')}</b> (${fmt(F.inv)}) kamu pindahkan ke investasi${F.tarik ? `, dan ${fmt(F.tarik)} ditarik kembali` : ''}.`);
  if (F.net > 0) links.push(netInv > 0 ? `🪙 Dari sisa uang ${fmt(F.net)}, <b>${Math.round(Math.min(100, netInv / F.net * 100))}%</b> sudah diinvestasikan${netInv < F.net ? ` — ${fmt(F.net - netInv)} masih di kas` : ''}.` : `🪙 Sisa uang ${fmt(F.net)} belum ada yang diinvestasikan bulan ini.`);
  else if (F.inc && netInv > 0) links.push(`⚠️ Pengeluaran melebihi pemasukan, tapi tetap top up ${fmt(netInv)} — artinya saldo kas tergerus ${fmt(netInv - F.net)}.`);
  if (D.inv.length && F.out && Math.abs(I.change) > 0) links.push(I.change >= 0
    ? `📈 Kenaikan harga portofolio (${fmt(I.change)}) setara <b>${Math.round(I.change / F.out * 100)}%</b> pengeluaranmu bulan ini.`
    : `📉 Penurunan portofolio (${fmt(-I.change)}) setara <b>${Math.round(-I.change / Math.max(1, dailyOut))} hari</b> pengeluaran.`);
  if (nwE) links.push(`🧭 Net worth: <b>${Math.round(shareInv)}%</b> di investasi, ${Math.round(100 - shareInv)}% kas.`);

  const top5 = F.rows.filter(t => t.tipe === 'out').sort((x, y) => +y.jumlah_idr - +x.jumlah_idr).slice(0, 5);
  const accRows = D.acc.map(a => ({ a, s: balanceOf(a, D.tx.filter(t => t.tanggal <= sPrev)), e: balanceOf(a, D.tx.filter(t => t.tanggal <= eNow)) }))
    .filter(x => x.s || x.e || x.a.aktif !== false).sort((x, y) => y.e - x.e);

  // Tren net worth 6 bulan
  const trend = [];
  for (let k = 5; k >= 0; k--) {
    const m = shift(month, -k), d = endOf(m) < today() ? endOf(m) : today();
    if (m > today().slice(0, 7)) continue;
    const iv = investAt(d), k2 = kasAt(d);
    if (!iv.value && !k2 && !D.tx.some(t => t.tanggal <= d)) continue;
    trend.push({ m, kas: k2, inv: iv.value, nw: k2 + iv.value, est: iv.src === 'est' && iv.value > 0 });
  }
  const maxNw = Math.max(1, ...trend.map(t => t.nw));

  const delta = (a, b, invert = false) => { const v = pct(a, b); if (v == null) return ''; const good = invert ? v <= 0 : v >= 0;
    return `<small class="rv-delta ${good ? 'good' : 'bad'}">${v >= 0 ? '▲' : '▼'} ${pctS(v).replace(/[+−]/, '')}</small>`; };

  // ----- Data grafik -----
  const months6 = [5, 4, 3, 2, 1, 0].map(k => shift(month, -k));
  const fin6 = months6.map(m => finOf(m));
  const firstData = fin6.findIndex(f => f.rows.length || f.inv);
  const m6 = firstData < 0 ? months6.slice(-1) : months6.slice(firstData), f6 = fin6.slice(firstData < 0 ? 5 : firstData);
  const catTop = cats.filter(c => c.now > 0).slice(0, 5);
  const catRest = cats.filter(c => c.now > 0).slice(5).reduce((a, c) => a + c.now, 0);
  const catItems = [...catTop.map((c, i) => ({ label: catName(c.id), value: c.now, color: PAL[i] })), ...(catRest ? [{ label: 'Lainnya', value: catRest, color: PAL[5] }] : [])];
  const allocItems = Object.entries(I.alloc).sort((a, b) => b[1] - a[1]).map(([j, v], i) => ({ label: `${JENIS[j]?.icon || ''} ${JENIS[j]?.label || j}`, value: v, color: PAL[i % 6] }));
  const H = D.L ? habitMonth(D.L, month) : null, Td = D.L ? todoMonth(D.L, month) : null, G = D.L ? gymMonth(D.L, month) : null, S = D.L ? sleepMonth(D.L, month) : null;
  const tgt = D.L ? D.L.tprog.filter(x => x.t.status === 'aktif') : [];
  const tgtAvg = tgt.length ? tgt.reduce((a, x) => a + x.pct, 0) / tgt.length : null;
  V = { F, P, I, nwE, nwS, kasE, running, score, scored, okN, hl, links, jRows, buds, over, trend, m6, f6, catItems, allocItems, H, Td, G, S, tgt, tgtAvg, top5 };

  el.querySelector('#rv-body').innerHTML = `
    <nav class="rv-nav">${[['rv-fin', '💰 Keuangan'], ['rv-inv', '📈 Investasi'], ['rv-link', '🔗 Keuangan × Investasi'], ['rv-nw', '🧭 Net worth'],
      ...(D.L ? [['rv-habit', '✅ Habit'], ['rv-todo', '📝 To-do'], ['rv-gym', '🏋️ Gym'], ['rv-target', '🎯 Target']] : []), ['rv-refl', '📝 Refleksi']]
      .map(([id, l]) => `<a href="#" data-go="${id}">${l}</a>`).join('')}</nav>
    ${running ? `<p class="rv-note">⏳ Bulan ini masih berjalan — angka sampai hari ini. Review lengkap tersedia tanggal 1 bulan depan.</p>` : ''}

    <section class="card rv-hero">
      <div class="rv-score">
        <div class="rv-ring" style="--p:${scored.length ? okN / scored.length * 100 : 0}"><b>${okN}/${scored.length || 0}</b><small>skor</small></div>
        <div><h2>${scored.length && okN === scored.length ? 'Bulan yang mantap! 🎉' : okN >= scored.length / 2 ? 'Cukup baik 👍' : 'Ada yang perlu dibenahi'}</h2>
          <p class="muted small">Net worth akhir ${running ? 'hari ini' : 'bulan'}: <b class="rv-big">${fmt(nwE)}</b> ${delta(nwE, nwS)}</p></div>
      </div>
      <ul class="rv-checks">${score.map(([ok, t, d]) => `
        <li class="${ok === null ? 'na' : ok ? 'ok' : 'warn'}"><span>${ok === null ? '⚪' : ok ? '✅' : '⚠️'}</span><div><b>${t}</b><small class="muted">${d}</small></div></li>`).join('')}</ul>
      <div class="rv-rings">
        <div>${ring(F.inc ? Math.max(0, F.rate) : null, { color: C_IN, label: 'Savings rate' })}<span>Savings rate</span></div>
        ${H && H.pct != null ? `<div>${ring(H.pct, { color: '#b453c4', label: 'Habit' })}<span>Habit</span></div>` : ''}
        ${Td && Td.n ? `<div>${ring(Td.pct, { color: C_INV, label: 'To-do' })}<span>To-do selesai</span></div>` : ''}
        ${tgtAvg != null ? `<div>${ring(tgtAvg, { color: '#d9a400', label: 'Target' })}<span>Rata-rata target</span></div>` : ''}
        ${G && (G.n || D.L.workouts.length) ? `<div>${ring(Math.min(100, G.perWeek / 3 * 100), { color: C_OUT, label: 'Olahraga' })}<span>Olahraga ${String(Math.round(G.perWeek * 10) / 10).replace('.', ',')}×/mgg</span></div>` : ''}
      </div>
      ${hl.length ? `<div class="rv-hl"><h3>💡 Sorotan</h3><ul>${hl.map(h => `<li>${h}</li>`).join('')}</ul></div>` : ''}
    </section>

    <h2 class="rv-sec" id="rv-fin">💰 Financial</h2>
    <div class="grid fn-sum rv-tiles">
      ${tile('⬇️', 'Pemasukan', fmt(F.inc), delta(F.inc, P.inc), avgInc != null ? `rata-rata 3 bln ${fmt(avgInc)}` : '')}
      ${tile('⬆️', 'Pengeluaran', fmt(F.out), delta(F.out, P.out, true), avgOut != null ? `rata-rata 3 bln ${fmt(avgOut)}` : '')}
      ${tile(F.net >= 0 ? '🪙' : '⚠️', 'Sisa (ditabung)', sfmt(F.net), '', [F.inc ? `savings rate ${pctS(F.rate).replace('+', '')}` : '', F.inv ? `📈 ${fmt(F.inv)} ke investasi` : '', F.tarik ? `ditarik ${fmt(F.tarik)}` : ''].filter(Boolean).join(' · '))}
      ${tile('🏦', 'Total saldo akun', fmt(kasE), delta(kasE, kasS), `awal bulan ${fmt(kasS)}`)}
    </div>
    <div class="rv-cols rv-cols-chart">
      <section class="card"><h3>Pemasukan vs pengeluaran <small class="muted">${m6.length} bulan</small></h3>
        ${groupedBars({ cats: m6.map(BLN), series: [{ name: 'Pemasukan', color: C_IN, values: f6.map(f => f.inc) }, { name: 'Pengeluaran', color: C_OUT, values: f6.map(f => f.out) }, ...(f6.some(f => f.inv) ? [{ name: 'Ke investasi', color: C_INV, values: f6.map(f => f.inv) }] : [])], highlight: m6.length - 1 })}
      </section>
      <section class="card"><h3>Komposisi pengeluaran</h3>
        ${catItems.length ? donut({ items: catItems, center: shortN(F.out), sub: 'pengeluaran' }) : '<p class="muted">Belum ada pengeluaran.</p>'}
      </section>
    </div>

    <div class="rv-cols">
      <section class="card">
        <h3>Pengeluaran per kategori <small class="muted">vs ${BLN(shift(month, -1))}</small></h3>
        ${cats.length ? `<ul class="rv-cats">${cats.map(c => { const v = pct(c.now, c.prev); return `
          <li><div class="rv-cat-top"><span>${esc(catName(c.id))}</span><b>${fmt(c.now)}</b>
            ${c.prev ? `<small class="rv-delta ${v <= 0 ? 'good' : 'bad'}">${v >= 0 ? '▲' : '▼'} ${pctS(v).replace(/[+−]/, '')}</small>` : c.now ? '<small class="muted">baru</small>' : ''}</div>
            <div class="rv-bar2"><i class="now" style="width:${c.now / maxCat * 100}%"></i><i class="prev" style="width:${c.prev / maxCat * 100}%"></i></div></li>`; }).join('')}</ul>
          <p class="rv-legend muted small"><i class="now"></i> ${BLN(month)} <i class="prev"></i> ${BLN(shift(month, -1))}</p>`
          : '<p class="muted">Belum ada pengeluaran tercatat.</p>'}
      </section>
      <section class="card">
        <h3>Budget vs realisasi</h3>
        ${buds.length ? `<ul class="rv-buds">${buds.map(x => `
          <li class="${x.pct > 100 ? 'over' : x.pct >= 80 ? 'near' : ''}"><div class="rv-cat-top"><span>${esc(catName(x.b.category_id))}</span>
            <small>${fmt(x.used)} / ${fmt(+x.b.limit_idr)}</small><b>${Math.round(x.pct)}%</b></div>
            <div class="progress progress-sm"><i style="width:${Math.min(100, x.pct)}%"></i></div></li>`).join('')}</ul>`
          : `<p class="muted">Belum ada budget untuk ${BULAN(month)}. Atur di halaman Finance.</p>`}
        <h3 class="rv-mt">5 pengeluaran terbesar</h3>
        ${top5.length ? `<ol class="rv-top">${top5.map(t => `<li><span>${esc(t.catatan || catName(t.category_id))}<small class="muted"> · ${parse(t.tanggal).getDate()} ${BLN(month)}</small></span><b>${fmt(+t.jumlah_idr)}</b></li>`).join('')}</ol>` : '<p class="muted">–</p>'}
      </section>
    </div>

    <section class="card">
      <h3>Saldo akun <small class="muted">awal → akhir ${running ? '(hari ini)' : 'bulan'}</small></h3>
      ${accRows.length ? `<div class="rv-scroll"><table class="rv-table"><thead><tr><th>Akun</th><th class="num">Awal</th><th class="num">Akhir</th><th class="num">Perubahan</th></tr></thead><tbody>
        ${accRows.map(x => `<tr><td>${esc(x.a.nama)}</td><td class="num">${fmt(x.s)}</td><td class="num">${fmt(x.e)}</td><td class="num ${x.e - x.s >= 0 ? 'amt-in' : 'amt-out'}">${sfmt(x.e - x.s)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Belum ada akun.</p>'}
    </section>

    <h2 class="rv-sec" id="rv-inv">📈 Investment</h2>
    ${D.inv.length ? `
    ${I.est ? `<p class="rv-note">≈ Sebagian nilai portofolio <b>perkiraan</b> dari transaksi & harga tercatat (snapshot otomatis baru tersimpan sejak fitur Review dipakai). Mulai sekarang angkanya makin akurat.</p>` : ''}
    <div class="grid fn-sum rv-tiles">
      ${tile('💎', 'Nilai portofolio', fmt(I.B.value), delta(I.B.value, I.A.value), `awal bulan ${fmt(I.A.value)}`)}
      ${tile('🧱', 'Setoran bersih', sfmt(I.net), '', `beli ${fmt(I.beli)}${I.jual ? ` · jual ${fmt(I.jual)}` : ''}`)}
      ${tile(I.change >= 0 ? '📈' : '📉', 'Naik/turun karena harga', sfmt(I.change), I.ret != null ? `<small class="rv-delta ${I.change >= 0 ? 'good' : 'bad'}">${pctS(I.ret)}</small>` : '', 'di luar setoran')}
      ${tile('✅', 'Untung terealisasi', I.realized ? sfmt(I.realized) : '–', '', 'dari penjualan bulan ini')}
    </div>
    <div class="rv-cols">
      <section class="card">
        <h3>Performa aset bulan ini</h3>
        ${I.per.length ? `<ul class="rv-perf">${[...I.per].sort((x, y) => y.ch - x.ch).map(x => `
          <li><span>${JENIS[x.a.jenis]?.icon || '•'} ${esc(x.a.nama)}${x.flow ? `<small class="muted"> · setor ${sfmt(x.flow)}</small>` : ''}</span>
            <b class="${x.ch >= 0 ? 'amt-in' : 'amt-out'}">${sfmt(x.ch)}${x.pct != null ? ` <small>(${pctS(x.pct)})</small>` : ''}</b></li>`).join('')}</ul>` : '<p class="muted">Belum ada aset dengan nilai.</p>'}
      </section>
      <section class="card">
        <h3>Alokasi akhir ${running ? 'hari ini' : 'bulan'}</h3>
        ${allocItems.length ? donut({ items: allocItems, center: shortN(I.B.value), sub: 'portofolio' }) : '<p class="muted">–</p>'}
      </section>
    </div>` : '<section class="card"><p class="muted">Belum ada aset investasi. Tambahkan di halaman Invest.</p></section>'}

    <h2 class="rv-sec" id="rv-link">🔗 Keuangan × Investasi</h2>
    <section class="card">
      ${links.length ? `<ul class="rv-links">${links.map(l => `<li>${l}</li>`).join('')}</ul>` : '<p class="muted">Belum cukup data.</p>'}
      ${jRows.length ? `<h3 class="rv-mt">Performa per jenis investasi</h3>
        <div class="rv-scroll"><table class="rv-table"><thead><tr><th>Jenis</th><th class="num">Awal</th><th class="num">Setoran</th><th class="num">Naik/turun harga</th><th class="num">Akhir</th></tr></thead><tbody>
        ${jRows.map(r => `<tr><td>${JENIS[r.j]?.icon || ''} ${JENIS[r.j]?.label || r.j}</td><td class="num">${fmt(r.vs)}</td><td class="num">${r.flow ? sfmt(r.flow) : '–'}</td>
          <td class="num ${r.ch >= 0 ? 'amt-in' : 'amt-out'}">${sfmt(r.ch)}${r.pct != null ? ` <small>(${pctS(r.pct)})</small>` : ''}</td><td class="num"><b>${fmt(r.ve)}</b></td></tr>`).join('')}
        </tbody></table></div>` : ''}
    </section>

    <h2 class="rv-sec" id="rv-nw">🧭 Net worth</h2>
    <section class="card">
      ${trend.length > 1 ? lineChart({ cats: trend.map(t => BLN(t.m)), series: [
          { name: 'Net worth', color: 'var(--primary)', values: trend.map(t => t.nw), area: true },
          { name: 'Investasi', color: C_INV, values: trend.map(t => t.inv), dash: true },
          { name: 'Kas', color: C_KAS, values: trend.map(t => t.kas) }] }) + `
        <details class="rv-more"><summary class="muted small">Lihat rincian per bulan</summary>
        <div class="rv-trend">${trend.map(t => `
          <div class="rv-tcol ${t.m === month ? 'on' : ''} ${t.est ? 'est' : ''}" title="${BULAN(t.m)}: kas ${fmt(t.kas)} + investasi ${fmt(t.inv)}${t.est ? ' (investasi perkiraan)' : ''}">
            <span class="rv-tv">${short(t.nw)}</span>
            <div class="rv-stack" style="height:${Math.max(6, t.nw / maxNw * 150)}px">
              <i class="inv" style="flex:${Math.max(0, t.inv)}"></i><i class="kas" style="flex:${Math.max(0, t.kas)}"></i></div>
            <small>${BLN(t.m)}</small></div>`).join('')}</div>
        <p class="rv-legend muted small"><i class="kas"></i> Kas (saldo akun) <i class="inv"></i> Investasi${trend.some(t => t.est) ? ' · arsiran = investasi perkiraan' : ''}</p></details>`
        : `<p class="muted">Net worth: <b>${fmt(nwE)}</b> (kas ${fmt(kasE)} + investasi ${fmt(I.B.value)}). Grafik muncul setelah ada data 2 bulan.</p>`}
    </section>

    ${D.L ? lifeHtml(D.L, month) : ''}

    <h2 class="rv-sec" id="rv-refl">📝 Refleksi & aksi</h2>
    <div id="rv-reflect"><p class="muted">Memuat…</p></div>`;
  el.querySelectorAll('.rv-ring').forEach(r => requestAnimationFrame(() => r.classList.add('go')));
  el.querySelectorAll('[data-go]').forEach(a => a.onclick = e => { e.preventDefault(); el.querySelector('#' + a.dataset.go)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}

function tile(icon, label, value, delta, sub) {
  return `<div class="card tile"><span class="tile-icon">${icon}</span><span class="tile-label">${label}</span>
    <span class="tile-value">${value} ${delta || ''}</span>${sub ? `<small class="muted">${sub}</small>` : ''}</div>`;
}
const short = n => { const a = Math.abs(n); return (n < 0 ? '−' : '') + (a >= 1e9 ? (a / 1e9).toFixed(1).replace('.', ',') + 'M' : a >= 1e6 ? (a / 1e6).toFixed(1).replace('.', ',') + 'jt' : Math.round(a / 1e3) + 'rb'); };

function allocHtml(alloc) {
  const tot = Object.values(alloc).reduce((a, b) => a + b, 0);
  if (!tot) return '<p class="muted">–</p>';
  const rows = Object.entries(alloc).sort((a, b) => b[1] - a[1]);
  return `<div class="rv-alloc">${rows.map(([j, v], i) => `<i class="a${i % 6}" style="flex:${v}" title="${JENIS[j]?.label || j}: ${Math.round(v / tot * 100)}%"></i>`).join('')}</div>
    <ul class="rv-alloc-l">${rows.map(([j, v], i) => `<li><i class="a${i % 6}"></i>${JENIS[j]?.icon || ''} ${JENIS[j]?.label || j}<b>${Math.round(v / tot * 100)}%</b><small class="muted">${fmt(v)}</small></li>`).join('')}</ul>`;
}

// ---------- Refleksi & aksi (disimpan sebagai catatan tipe "review" di Note & Journal) ----------
function parseNote(n) {
  const isi = n?.isi || '', ref = [], aksi = [];
  let sec = 'ref';
  for (const l of isi.split('\n')) {
    if (/^##\s*Refleksi/i.test(l)) { sec = 'ref'; continue; }
    if (/^##\s*Aksi/i.test(l)) { sec = 'aksi'; continue; }
    const m = l.match(/^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/);
    if (sec === 'aksi' && m) aksi.push({ done: m[1] !== ' ', text: m[2] });
    else if (sec === 'ref') ref.push(l);
  }
  return { ref: ref.join('\n').trim(), aksi };
}
const buildIsi = (ref, aksi) => `## Refleksi\n${ref.trim()}\n\n## Aksi bulan depan\n${aksi.map(a => `- [${a.done ? 'x' : ' '}] ${a.text}`).join('\n')}`;

async function loadNotes() {
  const uid = state.viewing.id, m = month;
  const { data, error } = await sb.from('notes').select('*').eq('user_id', uid).eq('tipe', 'review')
    .in('tanggal', [`${m}-01`, `${shift(m, -1)}-01`]);
  if (!el.isConnected || m !== month) return;
  const box = el.querySelector('#rv-reflect'); if (!box) return;
  if (error) { box.innerHTML = `<section class="card"><p class="muted">${/review|check|notes/i.test(error.message) ? '⚠️ Jalankan dulu <b>16_review.sql</b> di Supabase untuk menyimpan refleksi.' : esc(error.message)}</p></section>`; return; }
  note = (data || []).find(n => n.tanggal === `${m}-01`) || null;
  prevNote = (data || []).find(n => n.tanggal === `${shift(m, -1)}-01`) || null;
  drawReflect();
}

function drawReflect() {
  const box = el.querySelector('#rv-reflect'); if (!box) return;
  const cur = parseNote(note), prv = parseNote(prevNote);
  let aksi = cur.aksi.map(a => ({ ...a }));
  const ro = state.readOnly;
  box.innerHTML = `
    <div class="rv-cols">
      ${prv.aksi.length ? `<section class="card">
        <h3>🎯 Aksi dari review ${BULAN(shift(month, -1))}</h3>
        <p class="muted small">Sudah dijalankan? Centang yang berhasil.</p>
        <ul class="rv-aksi" id="rv-prev-aksi">${prv.aksi.map((a, i) => `<li class="${a.done ? 'done' : ''}" data-i="${i}"><span class="md-box">${a.done ? '✓' : ''}</span><span>${esc(a.text)}</span></li>`).join('')}</ul>
        <p class="muted small">${prv.aksi.filter(a => a.done).length}/${prv.aksi.length} terlaksana</p>
      </section>` : ''}
      <section class="card rv-ref-card">
        <h3>Refleksi ${BULAN(month)}</h3>
        ${ro ? `<div class="md">${esc(cur.ref || 'Belum ada refleksi.').replace(/\n/g, '<br>')}</div>` : `
        <textarea id="rv-ref" rows="5" placeholder="Apa yang berjalan baik? Pengeluaran apa yang bikin kaget? Keputusan investasi apa yang kamu ambil & kenapa?">${esc(cur.ref)}</textarea>`}
        <h3 class="rv-mt">✅ Aksi bulan depan</h3>
        <ul class="rv-aksi" id="rv-aksi"></ul>
        ${ro ? '' : `<form class="rv-add" id="rv-add"><input placeholder="Contoh: Batasi makan di luar maks Rp 1,5 jt" maxlength="160"><button class="btn btn-ghost btn-sm">＋</button></form>
        <div class="form-actions"><button class="btn" id="rv-save">💾 Simpan refleksi</button>
          <span class="muted small">Tersimpan juga di 🗒️ Catatan</span></div>`}
      </section>
    </div>`;
  const list = box.querySelector('#rv-aksi');
  const drawAksi = () => {
    list.innerHTML = aksi.map((a, i) => `<li class="${a.done ? 'done' : ''}" data-i="${i}"><span class="md-box">${a.done ? '✓' : ''}</span><span>${esc(a.text)}</span>${ro ? '' : '<button class="icon-btn sm" data-del title="Hapus">✕</button>'}</li>`).join('')
      || `<li class="muted small">${ro ? 'Belum ada.' : 'Tulis 1–3 hal konkret yang mau kamu lakukan bulan depan.'}</li>`;
  };
  drawAksi();
  if (ro) return;
  list.onclick = e => {
    const li = e.target.closest('li[data-i]'); if (!li) return;
    const i = +li.dataset.i;
    if (e.target.closest('[data-del]')) aksi.splice(i, 1); else aksi[i].done = !aksi[i].done;
    drawAksi();
  };
  box.querySelector('#rv-add').onsubmit = e => {
    e.preventDefault();
    const inp = e.target.querySelector('input'), t = inp.value.trim();
    if (!t) return;
    aksi.push({ done: false, text: t }); inp.value = ''; drawAksi(); inp.focus();
  };
  box.querySelector('#rv-save').onclick = async ev => {
    try { assertCanEdit(); } catch (err) { return toast(err.message, 'error'); }
    const isi = buildIsi(box.querySelector('#rv-ref').value, aksi);
    const btn = ev.currentTarget; btn.disabled = true;
    const row = { tipe: 'review', judul: `Review ${BULAN(month)}`, isi, tanggal: `${month}-01`, tags: ['review', 'keuangan'] };
    const res = note ? await sb.from('notes').update({ isi }).eq('id', note.id).select().single()
                     : await sb.from('notes').insert(row).select().single();
    btn.disabled = false;
    if (res.error) return toast('Gagal menyimpan: ' + (/check|tipe/i.test(res.error.message) ? 'jalankan dulu 16_review.sql' : res.error.message), 'error');
    note = res.data; sticker('📝 Refleksi tersimpan');
  };
  const pl = box.querySelector('#rv-prev-aksi');
  if (pl) pl.onclick = async e => {
    const li = e.target.closest('li[data-i]'); if (!li || !prevNote) return;
    const p = parseNote(prevNote), i = +li.dataset.i;
    p.aksi[i].done = !p.aksi[i].done;
    const isi = buildIsi(p.ref, p.aksi);
    const { data, error } = await sb.from('notes').update({ isi }).eq('id', prevNote.id).select().single();
    if (error) return toast(error.message, 'error');
    prevNote = data;
    li.classList.toggle('done', p.aksi[i].done); li.querySelector('.md-box').textContent = p.aksi[i].done ? '✓' : '';
    pl.nextElementSibling.textContent = `${p.aksi.filter(a => a.done).length}/${p.aksi.length} terlaksana`;
    if (p.aksi.every(a => a.done)) sticker('🎯 Semua aksi terlaksana!');
  };
}

// ---------- Infografis (siap disimpan sebagai PDF) ----------
function openInfographic() {
  document.querySelector('.rv-print')?.remove();
  const v = V, who = state.viewing?.display_name || '', m = month;
  const ink = '#1b2430';
  const cleanHl = h => h.replace(/<[^>]+>/g, '');
  const kpi = (l, val, sub, cls = '') => `<div class="ig-kpi ${cls}"><span>${l}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const ref = parseNote(note);
  const pages = [];
  pages.push(`
    <header class="ig-head">
      <div><p class="ig-eyebrow">BETTER ME · REVIEW BULANAN</p><h1>${BULAN(m)}</h1><p class="ig-who">${esc(who)}${v.running ? ' · sampai ' + parse(today()).getDate() + ' ' + BLN(m) : ''}</p></div>
      <div class="ig-score">${ring(v.scored.length ? v.okN / v.scored.length * 100 : 0, { size: 110, thick: 12, color: '#2a78d6', ink, track: '#e6ebf1' })}
        <span><b>${v.okN}/${v.scored.length}</b> indikator tercapai</span></div>
    </header>
    <div class="ig-kpis">
      ${kpi('Net worth', fmt(v.nwE), `${v.nwE >= v.nwS ? '▲' : '▼'} ${fmt(Math.abs(v.nwE - v.nwS))} vs bulan lalu`, v.nwE >= v.nwS ? 'up' : 'down')}
      ${kpi('Pemasukan', fmt(v.F.inc), v.P.inc ? `bulan lalu ${fmt(v.P.inc)}` : '')}
      ${kpi('Pengeluaran', fmt(v.F.out), v.P.out ? `bulan lalu ${fmt(v.P.out)}` : '')}
      ${kpi('Sisa / ditabung', sfmt(v.F.net), v.F.inc ? `savings rate ${Math.round(v.F.rate)}%` : '', v.F.net >= 0 ? 'up' : 'down')}
    </div>
    <section class="ig-card"><h3>💰 Pemasukan vs pengeluaran · ${v.m6.length} bulan</h3>
      ${groupedBars({ cats: v.m6.map(BLN), series: [{ name: 'Pemasukan', color: C_IN, values: v.f6.map(f => f.inc) }, { name: 'Pengeluaran', color: C_OUT, values: v.f6.map(f => f.out) }, ...(v.f6.some(f => f.inv) ? [{ name: 'Ke investasi', color: C_INV, values: v.f6.map(f => f.inv) }] : [])], height: 165, ink, grid: '#e6ebf1', highlight: v.m6.length - 1 })}
    </section>
    <div class="ig-row">
      <section class="ig-card"><h3>🧾 Komposisi pengeluaran</h3>
        ${v.catItems.length ? donut({ items: v.catItems, size: 124, thick: 20, center: shortN(v.F.out), sub: 'total', ink }) : '<p class="ig-muted">Belum ada pengeluaran.</p>'}
      </section>
      <section class="ig-card"><h3>🥧 Alokasi investasi</h3>
        ${v.allocItems.length ? donut({ items: v.allocItems, size: 124, thick: 20, center: shortN(v.I.B.value), sub: 'portofolio', ink }) : '<p class="ig-muted">Belum ada aset.</p>'}
      </section>
    </div>
    <div class="ig-row">
      <section class="ig-card"><h3>📈 Investasi bulan ini</h3>
        <div class="ig-mini">
          ${kpi('Nilai', fmt(v.I.B.value), `awal ${fmt(v.I.A.value)}`)}
          ${kpi('Hasil harga', sfmt(v.I.change), v.I.ret != null ? `${v.I.ret >= 0 ? '+' : ''}${(Math.round(v.I.ret * 10) / 10).toString().replace('.', ',')}%` : '', v.I.change >= 0 ? 'up' : 'down')}
          ${kpi('Setoran', sfmt(v.I.net), v.F.inv ? `top up ${fmt(v.F.inv)}` : '')}
        </div>
        ${v.jRows.length ? hBars(v.jRows.map((r, i) => ({ label: `${JENIS[r.j]?.label || r.j}`, value: r.ve, color: PAL[i % 6] })), { fmtV: shortN }) : ''}
      </section>
      <section class="ig-card"><h3>🔗 Keuangan × Investasi</h3>
        ${v.links.length ? `<ul class="ig-list">${v.links.map(l => `<li>${cleanHl(l)}</li>`).join('')}</ul>` : '<p class="ig-muted">Belum cukup data.</p>'}
      </section>
    </div>`);

  pages.push(`
    ${v.trend.length > 1 ? `<section class="ig-card"><h3>🧭 Net worth ${v.trend.length} bulan</h3>
      ${lineChart({ cats: v.trend.map(t => BLN(t.m)), series: [{ name: 'Net worth', color: '#2a78d6', values: v.trend.map(t => t.nw), area: true }, { name: 'Investasi', color: '#b453c4', values: v.trend.map(t => t.inv), dash: true }, { name: 'Kas', color: C_KAS, values: v.trend.map(t => t.kas) }], height: 150, ink, grid: '#e6ebf1' })}</section>` : ''}
    <div class="ig-rings">
      <div>${ring(v.F.inc ? Math.max(0, v.F.rate) : null, { size: 92, color: C_IN, ink, track: '#e6ebf1' })}<b>Savings rate</b><small>${fmt(v.F.net)}</small></div>
      <div>${ring(v.H?.pct ?? null, { size: 92, color: '#b453c4', ink, track: '#e6ebf1' })}<b>Habit</b><small>${v.H?.perfect ?? 0} hari sempurna</small></div>
      <div>${ring(v.Td?.n ? v.Td.pct : null, { size: 92, color: C_INV, ink, track: '#e6ebf1' })}<b>To-do</b><small>${v.Td?.n ? `${v.Td.done}/${v.Td.n} tugas` : '–'}</small></div>
      <div>${ring(v.tgtAvg, { size: 92, color: '#d9a400', ink, track: '#e6ebf1' })}<b>Target</b><small>${v.tgt.length} aktif</small></div>
      <div>${ring(v.G ? Math.min(100, v.G.perWeek / 3 * 100) : null, { size: 92, color: C_OUT, ink, track: '#e6ebf1' })}<b>Olahraga</b><small>${v.G ? `${v.G.n} sesi` : '–'}</small></div>
    </div>
    <div class="ig-row">
      <section class="ig-card"><h3>✅ Habit</h3>
        ${v.H?.rows?.length ? hBars(v.H.rows.slice(0, 7).map(r => ({ label: `${r.h.icon || ''} ${r.h.nama}`, value: r.pct, color: r.pct >= 70 ? C_IN : r.pct >= 50 ? '#d9a400' : C_OUT })), { fmtV: x => Math.round(x) + '%', max: 100 }) : '<p class="ig-muted">Belum ada habit.</p>'}
        ${v.S ? `<p class="ig-muted">😴 Rata-rata tidur ${String(Math.round(v.S.avg * 10) / 10).replace('.', ',')} jam (${v.S.n} malam)</p>` : ''}
      </section>
      <section class="ig-card"><h3>🏋️ Otot yang dilatih</h3>
        ${v.G && Object.keys(v.G.ot).length ? hBars(OTOT.map(o => ({ label: `${o.icon} ${o.id}`, value: v.G.ot[o.id] || 0, color: C_OUT })), { fmtV: x => x + '×' }) : '<p class="ig-muted">Belum ada sesi gym.</p>'}
        ${v.G ? `<p class="ig-muted">${v.G.n} sesi · ${Math.floor(v.G.mins / 60)}j ${v.G.mins % 60}m${v.G.prs.length ? ` · 🏆 ${v.G.prs.length} PR baru` : ''}</p>` : ''}
      </section>
    </div>
    <div class="ig-row">
      <section class="ig-card"><h3>🎯 Target</h3>
        ${v.tgt.length ? hBars(v.tgt.slice(0, 6).map(x => ({ label: `${x.t.icon || '🎯'} ${x.t.judul}`, value: x.pct, color: !x.pace || x.pace.diff >= 0 ? C_IN : x.pace.diff >= -10 ? '#d9a400' : C_OUT })), { fmtV: x => Math.round(x) + '%', max: 100 }) : '<p class="ig-muted">Belum ada target aktif.</p>'}
      </section>
      <section class="ig-card"><h3>📝 To-do</h3>
        ${v.Td?.n ? hBars(v.Td.byPri.filter(x => x.n).map(x => ({ label: { 1: '🔥 Penting', 2: '• Normal', 3: '☁️ Santai' }[x.p], value: x.done / x.n * 100, color: C_INV })), { fmtV: x => Math.round(x) + '%', max: 100 })
          + `<p class="ig-muted">${v.Td.missed} terlewat${v.Td.rut.n ? ` · rutinitas ${v.Td.rut.done}/${v.Td.rut.n}` : ''}</p>` : '<p class="ig-muted">Belum ada tugas.</p>'}
      </section>
    </div>
    ${v.hl.length ? `<section class="ig-card"><h3>💡 Sorotan</h3><ul class="ig-list">${v.hl.map(h => `<li>${cleanHl(h)}</li>`).join('')}</ul></section>` : ''}
    ${ref.ref || ref.aksi.length ? `<section class="ig-card"><h3>📝 Refleksi & aksi bulan depan</h3>
      ${ref.ref ? `<p class="ig-ref">${esc(ref.ref).replace(/\n/g, '<br>')}</p>` : ''}
      ${ref.aksi.length ? `<ul class="ig-aksi">${ref.aksi.map(a => `<li>${a.done ? '☑' : '☐'} ${esc(a.text)}</li>`).join('')}</ul>` : ''}</section>` : ''}
    <footer class="ig-foot">Dibuat otomatis oleh Better Me · ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</footer>`);

  const wrap = document.createElement('div');
  wrap.className = 'rv-print';
  wrap.innerHTML = `
    <div class="ig-bar">
      <b>🖨️ Infografis ${BULAN(m)}</b>
      <span class="ig-hint">Klik <b>Simpan PDF</b>, lalu pilih <b>"Save as PDF / Simpan sebagai PDF"</b> di jendela cetak.</span>
      <button class="btn" data-ig="print">💾 Simpan PDF</button>
      <button class="btn btn-ghost" data-ig="close">✕ Tutup</button>
    </div>
    <div class="ig-doc">${pages.map(pg => `<div class="ig-page"><div class="ig-in">${pg}</div></div>`).join('')}</div>`;
  document.body.appendChild(wrap);
  // Pastikan tiap halaman muat 1 lembar A4: kalau isinya kepanjangan, diperkecil sedikit
  requestAnimationFrame(() => wrap.querySelectorAll('.ig-in').forEach(inn => {
    const max = 1123 - 56, h = inn.scrollHeight;
    if (h > max) inn.style.zoom = (max / h).toFixed(3);
  }));
  document.body.classList.add('ig-open');
  const close = () => { wrap.remove(); document.body.classList.remove('ig-open'); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.querySelector('[data-ig=close]').onclick = close;
  wrap.querySelector('[data-ig=print]').onclick = () => {
    const t = document.title;
    document.title = `Review ${BULAN(m)}${who ? ' - ' + who : ''}`;     // jadi nama file PDF
    window.print();
    setTimeout(() => { document.title = t; }, 1000);
  };
}
