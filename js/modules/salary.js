// =========================================================
// 💼 Gaji — tabel per bagian (gaya spreadsheet) di halaman Finance
// Murni pencatatan: tidak membuat transaksi / mengubah saldo.
// Tabel bersifat TETAP: berlaku terus untuk bulan-bulan berikutnya sampai diubah.
//
// Rumus per baris:
//   simple : Total = Price × Qty
//   bagi   : Get = Price × %   ·   Total Pot = Pot × Qty   ·   Total = Get × Qty − Total Pot
//   potong : Total = Price × Qty, dikurangkan dari total gaji
// =========================================================
import { sb } from '../supabase.js';
import { state, assertCanEdit } from '../state.js';
import { toast, esc } from '../ui.js';
import { sticker } from '../fx.js';
import { parse, ymd } from '../date.js';
import { parseAmount, fmtInput } from './finance.js';

const HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const rp = n => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
const pctTxt = n => String(+Number(n).toFixed(2)).replace('.', ',') + '%';
const BULAN = m => parse(m + '-01').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
const shift = (m, n) => { const d = parse(m + '-01'); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7); };
const numIn = v => Number(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0;
const pctIn = v => Math.min(100, Number(String(v ?? '').replace(',', '.')) || 0);

// ---------- Template per jenis pekerjaan ----------
const row = (grup, nama, price = 0, qty = 1, extra = {}) => ({ grup, nama, jadwal: '', price, qty, pct: 100, pot: 0, ...extra });
export const JENIS_GAJI = {
  guru: {
    icon: '🧑‍🏫', label: 'Guru / pengajar', desc: 'Kelas & murid privat, bagi hasil %, potongan per murid',
    col: { nama: 'Nama / kelas', ket: 'Schedule', price: 'Price', qty: 'Qty' },
    make: () => ({ sections: [{ nama: 'PRIBADI', mode: 'simple' }, { nama: 'KELAS', mode: 'bagi' }],
      items: [row('PRIBADI', '', 0, 0), row('KELAS', '', 0, 0, { pct: 90 })] })
  },
  reguler: {
    icon: '🏢', label: 'Karyawan reguler', desc: 'Gaji pokok, tunjangan, lembur, potongan BPJS & pajak',
    col: { nama: 'Komponen', ket: 'Keterangan', price: 'Nominal', qty: 'Jumlah' },
    make: () => ({ sections: [{ nama: 'PENDAPATAN', mode: 'simple' }, { nama: 'POTONGAN', mode: 'potong' }],
      items: [row('PENDAPATAN', 'Gaji pokok'), row('PENDAPATAN', 'Tunjangan jabatan'), row('PENDAPATAN', 'Uang makan', 0, 22, { jadwal: 'per hari kerja' }),
        row('PENDAPATAN', 'Uang transport', 0, 22, { jadwal: 'per hari kerja' }), row('PENDAPATAN', 'Lembur', 0, 0, { jadwal: 'per jam' }),
        row('POTONGAN', 'BPJS Kesehatan (1%)'), row('POTONGAN', 'BPJS Ketenagakerjaan JHT (2%)'), row('POTONGAN', 'BPJS JP (1%)'), row('POTONGAN', 'PPh 21')] })
  },
  parttime: {
    icon: '⏱️', label: 'Part time', desc: 'Dibayar per jam / per shift',
    col: { nama: 'Komponen', ket: 'Keterangan', price: 'Tarif', qty: 'Jam / shift' },
    make: () => ({ sections: [{ nama: 'JAM KERJA', mode: 'simple' }, { nama: 'POTONGAN', mode: 'potong' }],
      items: [row('JAM KERJA', 'Shift hari kerja', 0, 0, { jadwal: 'per jam' }), row('JAM KERJA', 'Shift akhir pekan', 0, 0, { jadwal: 'per jam' }),
        row('JAM KERJA', 'Bonus / insentif'), row('POTONGAN', 'Keterlambatan', 0, 0)] })
  },
  freelance: {
    icon: '💻', label: 'Freelance', desc: 'Per proyek / klien, potong fee platform & pajak',
    col: { nama: 'Proyek / klien', ket: 'Keterangan', price: 'Fee', qty: 'Qty' },
    make: () => ({ sections: [{ nama: 'PROYEK', mode: 'bagi' }, { nama: 'POTONGAN', mode: 'potong' }],
      items: [row('PROYEK', '', 0, 1, { pct: 100 }), row('POTONGAN', 'Pajak (PPh)', 0, 1)] })
  }
};
const jenisOf = s => JENIS_GAJI[s?.jenis] ? s.jenis : 'guru';
// Satu tabel bisa gabungan beberapa pekerjaan: tiap bagian menyimpan jenisnya sendiri
const secJenis = (sec, slip) => JENIS_GAJI[sec?.jenis] ? sec.jenis : jenisOf(slip);
const colFor = (sec, slip) => JENIS_GAJI[secJenis(sec, slip)].col;
const jenisList = slip => { const l = [...new Set((slip?.sections || []).map(x => secJenis(x, slip)))]; return l.length ? l : [jenisOf(slip)]; };
const jenisPills = slip => jenisList(slip).map(k => `<span class="pill sal-jenis">${JENIS_GAJI[k].icon} ${JENIS_GAJI[k].label}</span>`).join('');
function build(k) { const t = JENIS_GAJI[k].make(); t.sections.forEach(x => { x.jenis = k; }); return t; }
// Tambahkan kerangka pekerjaan k ke tabel e (nama bagian bentrok → diberi akhiran)
function mergeJenis(e, k) {
  const t = build(k), short = { guru: 'MENGAJAR', reguler: 'KANTOR', parttime: 'PART TIME', freelance: 'FREELANCE' }[k];
  t.sections.forEach(sec => {
    let n = sec.nama;
    if (e.sections.some(x => x.nama === n)) { n = `${sec.nama} ${short}`; let i = 2; while (e.sections.some(x => x.nama === n)) n = `${sec.nama} ${short} ${i++}`; }
    t.items.filter(it => it.grup === sec.nama).forEach(it => { it.grup = n; });
    sec.nama = n;
  });
  e.sections.push(...t.sections); e.items.push(...t.items);
}
const MODES = { simple: 'Nominal × Jumlah', bagi: 'Pakai % & potongan', potong: 'Potongan (−)' };

// ---------- Rumus ----------
export function calcRow(r, mode) {
  const price = Number(r.price) || 0, qty = Number(r.qty) || 0;
  if (mode !== 'bagi') return { get: price, totPot: 0, total: price * qty };
  const get = price * (Number(r.pct) || 0) / 100, totPot = (Number(r.pot) || 0) * qty;
  return { get, totPot, total: get * qty - totPot };
}

// Slip versi lama (kelas + jenis tarif) → baris tabel
function normalize(s) {
  if (!s) return null;
  if ((s.sections || []).length) return s;
  const items = (s.items || []).map(i => {
    if ('price' in i) return i;
    const m = Number(i.murid) || 0, p = Number(i.pertemuan) || 0, t = Number(i.tarif) || 0;
    const map = { murid_bulan: [t, m], murid_pertemuan: [t * p, m], kelas_pertemuan: [t, p], kelas_bulan: [t, 1] }[i.jenis_tarif] || [t, 1];
    return { grup: 'KELAS', nama: i.nama, jadwal: '', price: map[0], qty: map[1], pct: Number(i.bagi_hasil ?? 100), pot: 0 };
  });
  return { ...s, items, sections: [{ nama: 'KELAS', mode: 'bagi' }] };
}

export function calcSlip(s) {
  s = normalize(s) || { items: [], sections: [] };
  const secs = s.sections.map(sec => {
    const rows = s.items.filter(i => i.grup === sec.nama).map(r => ({ ...r, ...calcRow(r, sec.mode) }));
    return { ...sec, rows, total: rows.reduce((a, r) => a + r.total, 0), kotor: rows.reduce((a, r) => a + (Number(r.price) || 0) * (Number(r.qty) || 0), 0) };
  });
  const plus = secs.filter(x => x.mode !== 'potong'), minus = secs.filter(x => x.mode === 'potong');
  const pendapatan = plus.reduce((a, x) => a + x.total, 0), potTabel = minus.reduce((a, x) => a + x.total, 0);
  const subtotal = pendapatan - potTabel;
  const potPct = subtotal * (Number(s.potongan_pct) || 0) / 100;
  const potLain = (s.potongan || []).reduce((a, p) => a + (Number(p.jumlah) || 0), 0);
  const tambah = (s.tambahan || []).reduce((a, p) => a + (Number(p.jumlah) || 0), 0);
  return { secs, pendapatan, potTabel, subtotal, kotor: plus.reduce((a, x) => a + x.kotor, 0), potPct, potLain, tambah, bersih: subtotal - potPct - potLain + tambah };
}

// ---------- Komponen ----------
export function createSalary(box, { onMonth } = {}) {
  let slips = [], schedules = [], month = null, loaded = false, failed = false;
  let edit = null;   // salinan slip yang sedang diedit

  async function load() {
    const uid = state.viewing.id;
    const [s, sc] = await Promise.all([
      sb.from('salary_slips').select('*').eq('user_id', uid).order('bulan', { ascending: false }),
      sb.from('schedules').select('judul,hari,jam_mulai,jam_selesai').eq('user_id', uid).eq('aktif', true)
    ]);
    if (!box.isConnected) return;
    failed = !!s.error;
    slips = (s.data || []).map(normalize); schedules = sc.data || []; loaded = true;
    if (month) draw();
  }

  function show(m) { if (edit && m !== month) edit = null; month = m; if (loaded) draw(); }

  // Tabel yang berlaku di bulan m = tabel terakhir yang dibuat pada/sebelum m (menetap terus)
  const slipFor = m => slips.find(s => s.bulan <= m) || null;
  const totalFor = m => { const s = slipFor(m); return s ? Number(s.total_bersih) : null; };

  // Jadwal dari Jadwal Rutin dengan format seperti Excel: "35 [16.00-17.30]"
  function jadwalOf(nama) {
    const n = nama.trim().toLowerCase();
    if (!n) return '';
    const s = schedules.find(x => x.judul.trim().toLowerCase() === n) || schedules.find(x => x.judul.toLowerCase().includes(n) || n.includes(x.judul.toLowerCase()));
    if (!s) return '';
    const hm = t => String(t || '').slice(0, 5).replace(':', '.');
    return `${[...s.hari].sort().join('')} [${hm(s.jam_mulai)}${s.jam_selesai ? '-' + hm(s.jam_selesai) : ''}]`;
  }

  function draw() {
    if (failed) {
      box.innerHTML = state.readOnly ? '' : `<header class="sched-head"><h2>💼 Gaji</h2></header>
        <p class="muted small">Fitur gaji belum aktif — jalankan <b>08_gaji.sql</b> lalu <b>09_gaji_tabel.sql</b> di Supabase.</p>`;
      return;
    }
    if (edit) return drawEdit();
    const slip = slipFor(month);
    const prevSlip = slip ? slipFor(shift(slip.bulan, -1)) : null;   // versi tabel sebelumnya (kalau pernah berubah)
    // Riwayat 6 bulan terakhir (pakai tabel yang berlaku tiap bulan)
    const first = slips.length ? slips[slips.length - 1].bulan : null;
    const hist = [];
    for (let k = 5; k >= 0; k--) { const m = shift(month, -k); if (first && m >= first) hist.push({ bulan: m, total: totalFor(m) }); }
    const changed = hist.some((h, k) => k && h.total !== hist[k - 1].total);
    const max = Math.max(1, ...hist.map(h => h.total));

    box.innerHTML = `
      <header class="sched-head">
        <h2>💼 Gaji <span class="muted small">${BULAN(month)}</span> ${slip ? jenisPills(slip) : ''}</h2>
        <div class="date-nav" data-edit>
          ${slip ? `<button class="btn btn-ghost btn-sm" data-act="copy">📋 Salin teks</button><button class="btn btn-sm" data-act="edit">✏️ Edit tabel</button>`
                 : ''}
        </div>
      </header>
      ${slip ? `<p class="sal-tetap muted small">📌 Tabel tetap — berlaku sejak <b>${BULAN(slip.bulan)}</b> dan otomatis terbawa ke bulan berikutnya. Ubah kapan saja lewat ✏️ Edit tabel.</p>`
        + viewTable(slip, prevSlip) : state.readOnly ? `<div class="empty sal-empty"><div class="empty-icon">🧮</div><p class="muted">Belum ada tabel gaji.</p></div>` : pickTemplate()}
      ${hist.length > 1 && changed ? `
        <div class="sal-hist"><span class="muted small">Riwayat total gaji</span>
          <div class="sal-bars">${hist.map(h => `
            <button class="sal-bar ${h.bulan === month ? 'on' : ''}" data-m="${h.bulan}" title="${BULAN(h.bulan)}: ${rp(h.total)}">
              <span class="sal-bar-v">${(h.total / 1e6).toFixed(1).replace('.', ',')}jt</span>
              <i style="height:${Math.max(4, h.total / max * 70)}px"></i>
              <small>${parse(h.bulan + '-01').toLocaleDateString('id-ID', { month: 'short' })}</small></button>`).join('')}</div></div>` : ''}`;
    const picked = () => [...box.querySelectorAll('[data-tpl][aria-pressed=true]')].map(b => b.dataset.tpl);
    box.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => {
      b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      const n = picked().length, go = box.querySelector('[data-tplgo]');
      go.disabled = !n;
      go.textContent = n ? `🧮 Buat tabel gaji${n > 1 ? ` (${n} pekerjaan)` : ''}` : '🧮 Pilih minimal 1 pekerjaan';
    });
    const go = box.querySelector('[data-tplgo]');
    if (go) go.onclick = () => {
      try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
      startEdit(null, picked());
    };

    box.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      if (b.dataset.act === 'copy') return copyText(slip);
      try { assertCanEdit(); } catch (e) { return toast(e.message, 'error'); }
      if (b.dataset.act === 'edit') startEdit(slip);
      if (b.dataset.act === 'new') box.querySelector('.sal-tpls')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    box.querySelectorAll('[data-m]').forEach(b => b.onclick = () => onMonth?.(b.dataset.m));
  }

  function pickTemplate() {
    return `
      <p class="muted">Belum ada tabel gaji. Pilih pekerjaanmu — <b>boleh lebih dari satu</b> (misal guru + freelance). Cukup diisi <b>sekali</b>, tabelnya menetap untuk bulan-bulan berikutnya.</p>
      <div class="sal-tpls">${Object.entries(JENIS_GAJI).map(([k, j]) => `
        <button class="sal-tpl" data-tpl="${k}" aria-pressed="false"><span class="sal-tpl-chk">✓</span><span class="sal-tpl-ic">${j.icon}</span><b>${j.label}</b><small class="muted">${j.desc}</small></button>`).join('')}
      </div>
      <p class="sal-tpl-go"><button class="btn" data-tplgo disabled>🧮 Pilih minimal 1 pekerjaan</button></p>`;
  }

  // ---------- Tampilan tabel ----------
  function viewTable(slip, prev) {
    const c = calcSlip(slip), multi = jenisList(slip).length > 1;
    const diff = prev ? c.bersih - Number(prev.total_bersih) : null;
    const neg = sec => sec.mode === 'potong' ? '−' : '';
    return `
      ${c.secs.map(sec => { const col = colFor(sec, slip); return `
        <div class="sal-sec">
          <div class="sal-scroll"><table class="sal-table ${sec.mode}">
            <thead><tr><th class="c-no">No</th><th class="c-nama">${multi ? JENIS_GAJI[secJenis(sec, slip)].icon + ' ' : ''}${esc(sec.nama)}</th><th>${col.ket}</th><th class="num">${col.price}</th>
              ${sec.mode === 'bagi' ? '<th class="num">%</th><th class="num">Get</th>' : ''}<th class="num">${col.qty}</th>
              ${sec.mode === 'bagi' ? '<th class="num">Potongan</th><th class="num">Total Pot.</th>' : ''}<th class="num">Total</th></tr></thead>
            <tbody>${sec.rows.map((r, k) => `<tr>
              <td class="c-no">${k + 1}</td><td class="c-nama">${esc(r.nama)}</td><td class="c-jadwal">${esc(r.jadwal || '')}</td>
              <td class="num">${rp(r.price)}</td>
              ${sec.mode === 'bagi' ? `<td class="num">${pctTxt(r.pct)}</td><td class="num">${rp(r.get)}</td>` : ''}
              <td class="num">${r.qty || 0}</td>
              ${sec.mode === 'bagi' ? `<td class="num">${rp(r.pot)}</td><td class="num neg">${r.totPot ? '−' + rp(r.totPot) : '–'}</td>` : ''}
              <td class="num b ${sec.mode === 'potong' ? 'neg' : ''}">${neg(sec)}${rp(r.total)}</td></tr>`).join('') || `<tr><td colspan="10" class="muted">Belum ada baris.</td></tr>`}</tbody>
            <tfoot><tr><td colspan="${sec.mode === 'bagi' ? 9 : 5}" class="sal-subt">TOTAL ${esc(sec.nama)}</td><td class="num b ${sec.mode === 'potong' ? 'neg' : ''}">${neg(sec)}${rp(sec.total)}</td></tr></tfoot>
          </table></div>
        </div>`; }).join('')}
      ${c.potPct || c.potLain || c.tambah || c.potTabel ? `
        <ol class="sal-flow sal-adj">
          ${c.potTabel ? `<li><span>Total pendapatan</span><b>${rp(c.pendapatan)}</b></li><li class="minus"><span>Total potongan</span><b>−${rp(c.potTabel)}</b></li>` : ''}
          ${c.potPct || c.potLain || c.tambah ? `<li><span>Subtotal tabel</span><b>${rp(c.subtotal)}</b></li>` : ''}
          ${c.potPct ? `<li class="minus"><span>Potongan ${pctTxt(slip.potongan_pct)}</span><b>−${rp(c.potPct)}</b></li>` : ''}
          ${(slip.potongan || []).map(p => `<li class="minus"><span>${esc(p.nama)}</span><b>−${rp(p.jumlah)}</b></li>`).join('')}
          ${(slip.tambahan || []).map(p => `<li class="plus"><span>${esc(p.nama)}</span><b>+${rp(p.jumlah)}</b></li>`).join('')}
        </ol>` : ''}
      <div class="sal-grand">
        <span>TOTAL GAJI</span>
        <div><b>${rp(c.bersih)}</b>${diff !== null ? `<small class="${diff >= 0 ? 'amt-in' : 'amt-out'}">${diff >= 0 ? '▲' : '▼'} ${rp(Math.abs(diff))} vs tabel sebelumnya (${BULAN(prev.bulan)})</small>` : ''}</div>
      </div>
      ${slip.catatan ? `<p class="muted small">📝 ${esc(slip.catatan)}</p>` : ''}`;
  }

  // ---------- Mode edit (langsung di tabel) ----------
  function startEdit(slip, tpls = ['guru']) {
    if (slip) { edit = JSON.parse(JSON.stringify(normalize(slip))); edit.jenis = jenisOf(slip); edit.sections.forEach(x => { x.jenis = secJenis(x, slip); }); edit._base = slip.bulan; edit._new = false; }
    else {
      const list = [].concat(tpls).filter(k => JENIS_GAJI[k]);
      edit = { bulan: month, jenis: list[0] || 'guru', sections: [], items: [], potongan_pct: 0, potongan: [], tambahan: [], catatan: '', _base: month, _new: true };
      (list.length ? list : ['guru']).forEach(k => mergeJenis(edit, k));
    }
    edit.potongan = edit.potongan || []; edit.tambahan = edit.tambahan || [];
    edit._split = false;   // true = simpan sebagai versi baru mulai bulan ini
    draw();
  }

  function drawEdit() {
    const e = edit;
    const c = calcSlip(e);
    const have = jenisList(e);
    const older = !e._new && e._base < month;   // sedang melihat bulan setelah tabel dibuat
    box.innerHTML = `
      <header class="sched-head">
        <h2>✏️ Tabel gaji ${jenisPills(e)}</h2>
        <div class="date-nav">
          <button class="btn btn-ghost btn-sm" data-act="cancel">Batal</button>
          <button class="btn btn-sm" data-act="save">💾 Simpan</button>
        </div>
      </header>
      <div class="sal-opts">
        ${older ? `<label class="sal-split"><input type="checkbox" data-split ${e._split ? 'checked' : ''}>
          <span>Perubahan ini <b>mulai ${BULAN(month)}</b> saja <small class="muted">(bulan sebelumnya tetap pakai tabel lama — cocok untuk naik gaji / ganti kelas)</small></span></label>`
          : `<p class="muted small">📌 Tabel ini menetap untuk bulan-bulan berikutnya sampai kamu ubah.</p>`}
        <label class="sal-tplsel"><select data-tpladd>
          <option value="">＋ Tambah pekerjaan lain…</option>
          ${Object.entries(JENIS_GAJI).map(([k, j]) => `<option value="${k}">${j.icon} ${j.label}${have.includes(k) ? ' (lagi)' : ''}</option>`).join('')}</select></label>
      </div>
      ${c.secs.map((sec, si) => { const col = colFor(sec, e), sj = secJenis(sec, e); return `
        <div class="sal-sec editing" data-si="${si}">
          <div class="sal-sec-head">
            <select class="sal-sec-jenis" data-secjenis title="Bagian ini untuk pekerjaan apa">${Object.entries(JENIS_GAJI).map(([k, j]) =>
              `<option value="${k}" ${k === sj ? 'selected' : ''}>${j.icon}</option>`).join('')}</select>
            <input class="sal-sec-name" data-sec="nama" value="${esc(sec.nama)}" maxlength="30" aria-label="Nama bagian">
            <div class="seg">${Object.entries(MODES).map(([k, l]) =>
              `<button type="button" data-mode="${k}" class="${sec.mode === k ? 'active' : ''}">${k === 'simple' ? `${col.price} × ${col.qty}` : l}</button>`).join('')}
            </div>
            <button type="button" class="icon-btn sm" data-delsec title="Hapus bagian">🗑️</button>
          </div>
          <div class="sal-scroll"><table class="sal-table ${sec.mode} edit">
            <thead><tr><th class="c-no">No</th><th class="c-nama">${col.nama}</th><th>${col.ket}</th><th class="num">${col.price}</th>
              ${sec.mode === 'bagi' ? '<th class="num">%</th><th class="num">Get</th>' : ''}<th class="num">${col.qty}</th>
              ${sec.mode === 'bagi' ? '<th class="num">Potongan</th><th class="num">Total Pot.</th>' : ''}<th class="num">Total</th><th></th></tr></thead>
            <tbody>${sec.rows.map((r, k) => {
              const idx = e.items.indexOf(e.items.filter(i => i.grup === sec.nama)[k]);
              return `<tr data-i="${idx}">
                <td class="c-no">${k + 1}</td>
                <td class="c-nama"><input data-f="nama" value="${esc(r.nama)}" placeholder="${sj === 'guru' ? 'Nama murid / kelas' : col.nama}" ${sj === 'guru' ? 'list="sal-names"' : ''}></td>
                <td class="c-jadwal"><input data-f="jadwal" value="${esc(r.jadwal || '')}" placeholder="${sj === 'guru' ? '24 [13.30-14.30]' : 'opsional'}"></td>
                <td class="num"><input data-f="price" inputmode="numeric" value="${r.price ? fmtInput(Number(r.price)) : ''}" placeholder="0"></td>
                ${sec.mode === 'bagi' ? `<td class="num c-pct"><input data-f="pct" inputmode="decimal" value="${String(r.pct ?? 100).replace('.', ',')}"></td>
                  <td class="num calc" data-o="get">${rp(r.get)}</td>` : ''}
                <td class="num c-qty"><input data-f="qty" inputmode="numeric" value="${r.qty || ''}" placeholder="0"></td>
                ${sec.mode === 'bagi' ? `<td class="num"><input data-f="pot" inputmode="numeric" value="${r.pot ? fmtInput(Number(r.pot)) : ''}" placeholder="0"></td>
                  <td class="num calc neg" data-o="totPot">${r.totPot ? '−' + rp(r.totPot) : '–'}</td>` : ''}
                <td class="num calc b ${sec.mode === 'potong' ? 'neg' : ''}" data-o="total">${sec.mode === 'potong' ? '−' : ''}${rp(r.total)}</td>
                <td><button type="button" class="icon-btn sm" data-delrow title="Hapus baris">✕</button></td></tr>`;
            }).join('')}</tbody>
            <tfoot><tr><td colspan="${sec.mode === 'bagi' ? 9 : 5}" class="sal-subt">
                <button type="button" class="link-btn" data-addrow>＋ Tambah baris</button><span>TOTAL ${esc(sec.nama)}</span></td>
              <td class="num b ${sec.mode === 'potong' ? 'neg' : ''}" data-sectotal>${sec.mode === 'potong' ? '−' : ''}${rp(sec.total)}</td><td></td></tr></tfoot>
          </table></div>
        </div>`; }).join('')}
      <button type="button" class="btn btn-ghost btn-sm" data-act="addsec">＋ Tambah bagian</button>

      <details class="sal-extra" ${e.potongan.length || e.tambahan.length || Number(e.potongan_pct) ? 'open' : ''}>
        <summary class="muted small">Penyesuaian lain (opsional): potongan % total, kasbon, bonus…</summary>
        <label class="sal-pct"><span>Potongan % dari total tabel</span><input data-x="potongan_pct" inputmode="decimal" value="${String(e.potongan_pct || 0).replace('.', ',')}"></label>
        ${adjList('potongan', 'Potongan lain', 'Contoh: Kasbon, BPJS')}
        ${adjList('tambahan', 'Tambahan', 'Contoh: Bonus, transport, THR')}
      </details>
      <label class="sal-note"><span>Catatan <small class="muted">(opsional)</small></span><input data-x="catatan" maxlength="200" value="${esc(e.catatan || '')}"></label>

      <div class="sal-grand"><span>TOTAL GAJI</span><div><b data-grand>${rp(c.bersih)}</b></div></div>
      <datalist id="sal-names">${[...new Set(schedules.map(s => s.judul))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      ${!e._new ? `<p class="sal-del"><button type="button" class="link-btn danger-text" data-act="delete">🗑️ Hapus tabel ${e._base < month ? 'versi ' + BULAN(e._base) : 'ini'}</button></p>` : ''}`;
    bindEdit();
  }

  const adjList = (key, label, ph) => `
    <div class="sal-list" data-adj="${key}"><span class="field-label">${label}</span>
      ${edit[key].map((p, k) => `<div class="sal-li" data-k="${k}">
        <input data-a="nama" placeholder="${ph}" value="${esc(p.nama || '')}" maxlength="40">
        <div class="amt-input sm"><span>Rp</span><input data-a="jumlah" inputmode="decimal" value="${p.jumlah ? fmtInput(Number(p.jumlah)) : ''}" placeholder="0"></div>
        <button type="button" class="icon-btn sm" data-deladj="${k}">✕</button></div>`).join('')}
      <button type="button" class="link-btn" data-addadj>＋ Tambah</button></div>`;

  // Hitung ulang angka tanpa render ulang (supaya kursor tidak lompat)
  function recalc() {
    const c = calcSlip(edit);
    c.secs.forEach((sec, si) => {
      const wrap = box.querySelector(`.sal-sec[data-si="${si}"]`);
      if (!wrap) return;
      const mn = sec.mode === 'potong' ? '−' : '';
      wrap.querySelector('[data-sectotal]').textContent = mn + rp(sec.total);
      wrap.querySelectorAll('tbody tr').forEach((tr, k) => {
        const r = sec.rows[k];
        if (!r) return;
        tr.querySelectorAll('[data-o]').forEach(td => {
          const v = r[td.dataset.o];
          td.textContent = td.dataset.o === 'totPot' ? (v ? '−' + rp(v) : '–') : (td.dataset.o === 'total' ? mn : '') + rp(v);
        });
      });
    });
    box.querySelector('[data-grand]').textContent = rp(c.bersih);
  }

  function bindEdit() {
    const e = edit;
    box.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'cancel') { edit = null; return draw(); }
      if (a === 'save') return save();
      if (a === 'addsec') {
        let n = 'BAGIAN BARU', k = 2; while (e.sections.some(s => s.nama === n)) n = `BAGIAN BARU ${k++}`;
        const lastJ = secJenis(e.sections[e.sections.length - 1], e);
        const md = lastJ === 'guru' ? 'bagi' : 'simple';
        e.sections.push({ nama: n, mode: md, jenis: lastJ });
        e.items.push({ grup: n, nama: '', jadwal: '', price: 0, qty: md === 'bagi' ? 0 : 1, pct: md === 'bagi' ? 90 : 100, pot: 0 });
        drawEdit(); box.querySelector('.sal-sec:last-of-type .sal-sec-name')?.select(); return;
      }
      if (a === 'delete') return remove(b);
    });
    box.querySelector('[data-split]')?.addEventListener('change', ev => { e._split = ev.target.checked; });
    box.querySelector('[data-tpladd]').onchange = ev => {
      const k = ev.target.value; if (!k) return;
      mergeJenis(e, k); drawEdit();
      toast(`${JENIS_GAJI[k].icon} Bagian ${JENIS_GAJI[k].label} ditambahkan — hapus bagian yang tidak perlu dengan 🗑️`);
      box.querySelector('.sal-sec.editing:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    box.querySelectorAll('.sal-sec.editing').forEach(wrap => {
      const sec = e.sections[wrap.dataset.si];
      wrap.querySelector('[data-sec=nama]').onchange = ev => {
        const nn = ev.target.value.trim().toUpperCase() || sec.nama;
        if (nn !== sec.nama && e.sections.some(s => s.nama === nn)) { toast('Nama bagian sudah dipakai', 'error'); ev.target.value = sec.nama; return; }
        e.items.forEach(i => { if (i.grup === sec.nama) i.grup = nn; });
        sec.nama = nn; drawEdit();
      };
      wrap.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { sec.mode = b.dataset.mode; drawEdit(); });
      wrap.querySelector('[data-secjenis]').onchange = ev => { sec.jenis = ev.target.value; drawEdit(); };
      wrap.querySelector('[data-delsec]').onclick = ev => {
        const b = ev.currentTarget;
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Yakin?'; b.classList.add('danger'); return; }
        e.items = e.items.filter(i => i.grup !== sec.nama); e.sections.splice(wrap.dataset.si, 1); drawEdit();
      };
      wrap.querySelector('[data-addrow]').onclick = () => {
        const last = [...e.items].reverse().find(i => i.grup === sec.nama);
        const row = { grup: sec.nama, nama: '', jadwal: '', price: 0, qty: secJenis(sec, e) === 'guru' ? 0 : 1, pct: last?.pct ?? (sec.mode === 'bagi' ? 90 : 100), pot: last?.pot ?? 0 };
        const at = last ? e.items.indexOf(last) + 1 : e.items.length;
        e.items.splice(at, 0, row); drawEdit();
        wrap.ownerDocument.querySelector(`.sal-sec[data-si="${wrap.dataset.si}"] tbody tr:last-child [data-f=nama]`)?.focus();
      };
      wrap.querySelectorAll('[data-delrow]').forEach(b => b.onclick = () => {
        e.items.splice(Number(b.closest('tr').dataset.i), 1); drawEdit();
      });
      wrap.querySelectorAll('tbody tr').forEach(tr => {
        const it = e.items[tr.dataset.i];
        tr.querySelectorAll('[data-f]').forEach(inp => {
          inp.oninput = () => {
            const f = inp.dataset.f;
            if (f === 'price' || f === 'pot') { if (!/[a-z]/i.test(inp.value)) inp.value = fmtInput(parseAmount(inp.value)); it[f] = parseAmount(inp.value); }
            else if (f === 'pct') it.pct = pctIn(inp.value);
            else if (f === 'qty') it.qty = numIn(inp.value);
            else it[f] = inp.value;
            recalc();
          };
        });
        // Nama cocok dengan jadwal rutin → isi kolom Schedule otomatis
        tr.querySelector('[data-f=nama]').onchange = ev => {
          const j = tr.querySelector('[data-f=jadwal]');
          const sj = secJenis(e.sections.find(x => x.nama === it.grup), e);
          if (!j.value && sj === 'guru') { const v = jadwalOf(ev.target.value); if (v) { j.value = v; it.jadwal = v; } }
        };
      });
    });

    box.querySelectorAll('[data-x]').forEach(inp => inp.oninput = () => {
      if (inp.dataset.x === 'potongan_pct') e.potongan_pct = pctIn(inp.value); else e.catatan = inp.value;
      recalc();
    });
    box.querySelectorAll('[data-adj]').forEach(list => {
      const arr = e[list.dataset.adj];
      list.querySelector('[data-addadj]').onclick = () => { arr.push({ nama: '', jumlah: 0 }); drawEdit(); };
      list.querySelectorAll('[data-deladj]').forEach(b => b.onclick = () => { arr.splice(Number(b.dataset.deladj), 1); drawEdit(); });
      list.querySelectorAll('.sal-li').forEach(li => {
        const p = arr[li.dataset.k];
        li.querySelector('[data-a=nama]').oninput = ev => p.nama = ev.target.value;
        li.querySelector('[data-a=jumlah]').oninput = ev => {
          if (!/[a-z]/i.test(ev.target.value)) ev.target.value = fmtInput(parseAmount(ev.target.value));
          p.jumlah = parseAmount(ev.target.value); recalc();
        };
      });
    });
  }

  async function save() {
    try { assertCanEdit(); } catch (err) { return toast(err.message, 'error'); }
    const e = edit;
    const items = e.items.filter(i => String(i.nama).trim() || Number(i.price) || Number(i.qty))
      .map(i => ({ grup: i.grup, nama: String(i.nama).trim(), jadwal: String(i.jadwal || '').trim(), price: Number(i.price) || 0,
        qty: Number(i.qty) || 0, pct: Number(i.pct ?? 100), pot: Number(i.pot) || 0 }));
    if (!items.length) return toast('Tabel masih kosong', 'error');
    const sections = e.sections.filter(s => items.some(i => i.grup === s.nama));
    const potongan = e.potongan.filter(p => p.nama.trim() && p.jumlah > 0).map(p => ({ nama: p.nama.trim(), jumlah: p.jumlah }));
    const tambahan = e.tambahan.filter(p => p.nama.trim() && p.jumlah > 0).map(p => ({ nama: p.nama.trim(), jumlah: p.jumlah }));
    const c = calcSlip({ items, sections, potongan_pct: e.potongan_pct, potongan, tambahan });
    const bulan = e._new || e._split ? month : e._base;   // default: ubah tabel yang berlaku (menetap)
    const row = {
      user_id: state.me.id, bulan, jenis: secJenis(sections[0], e), items, sections, potongan_pct: Number(e.potongan_pct) || 0, potongan, tambahan,
      total_kotor: c.kotor, total_bagian: c.subtotal, total_bersih: c.bersih, catatan: (e.catatan || '').trim() || null,
      updated_at: new Date().toISOString()
    };
    const btn = box.querySelector('[data-act=save]'); btn.disabled = true;
    let { data, error } = await sb.from('salary_slips').upsert(row, { onConflict: 'user_id,bulan' }).select().single();
    if (error && /jenis/i.test(error.message)) {      // 13_gaji_template.sql belum dijalankan
      const { jenis, ...rest } = row;
      ({ data, error } = await sb.from('salary_slips').upsert(rest, { onConflict: 'user_id,bulan' }).select().single());
      if (!error) { data.jenis = jenis; if (jenis !== 'guru') toast('Tersimpan — jalankan 13_gaji_template.sql supaya jenis template ikut tersimpan', 'ok', { duration: 5000 }); }
    }
    btn.disabled = false;
    if (error) return toast('Gagal menyimpan: ' + (/sections|schema cache/i.test(error.message) ? 'jalankan dulu 09_gaji_tabel.sql di Supabase' : error.message), 'error');
    slips = [normalize(data), ...slips.filter(s => s.bulan !== bulan)].sort((a, b) => b.bulan.localeCompare(a.bulan));
    edit = null; draw(); sticker(`💼 ${rp(c.bersih)}`);
  }

  async function remove(btn) {
    if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Yakin hapus? Klik lagi'; return; }
    try { assertCanEdit(); } catch (err) { return toast(err.message, 'error'); }
    const bulan = edit._base;
    const { error } = await sb.from('salary_slips').delete().eq('user_id', state.me.id).eq('bulan', bulan);
    if (error) return toast(error.message, 'error');
    slips = slips.filter(s => s.bulan !== bulan);
    edit = null; draw(); toast('Tabel gaji dihapus');
  }

  async function copyText(slip) {
    const c = calcSlip(slip);
    const L = [`SLIP GAJI ${BULAN(month).toUpperCase()}${state.viewing ? ' — ' + state.viewing.display_name : ''}`];
    c.secs.forEach(sec => {
      L.push('', `▸ ${sec.nama}`);
      sec.rows.forEach((r, k) => L.push(sec.mode === 'bagi'
        ? `${k + 1}. ${r.nama}${r.jadwal ? ' ' + r.jadwal : ''}: ${rp(r.price)} × ${pctTxt(r.pct)} = ${rp(r.get)} × ${r.qty}${r.totPot ? ` − ${rp(r.totPot)}` : ''} = ${rp(r.total)}`
        : `${k + 1}. ${r.nama}${r.jadwal ? ' ' + r.jadwal : ''}: ${rp(r.price)} × ${r.qty} = ${rp(r.total)}`));
      L.push(`TOTAL ${sec.nama}: ${sec.mode === 'potong' ? '−' : ''}${rp(sec.total)}`);
    });
    if (c.potPct) L.push('', `Potongan ${pctTxt(slip.potongan_pct)}: −${rp(c.potPct)}`);
    (slip.potongan || []).forEach(p => L.push(`${p.nama}: −${rp(p.jumlah)}`));
    (slip.tambahan || []).forEach(p => L.push(`${p.nama}: +${rp(p.jumlah)}`));
    L.push('', `TOTAL GAJI: ${rp(c.bersih)}`);
    try { await navigator.clipboard.writeText(L.join('\n')); toast('Rincian disalin 📋'); }
    catch { toast('Gagal menyalin — browser tidak mengizinkan', 'error'); }
  }

  load();
  return { show };
}
