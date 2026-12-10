// Snapshot harian nilai portofolio → dipakai Review Bulanan (nilai awal/akhir bulan, net worth)
import { sb } from '../supabase.js';
import { state } from '../state.js';
import { today } from '../date.js';

let lastKey = '';

// rows: [{ a: investment, p: hasil position() }] — hanya disimpan untuk akun sendiri & harga live
export async function saveSnapshot(rows) {
  if (!state.me || state.readOnly || !rows?.length) return;
  const invest = rows.reduce((s, r) => s + (r.p.valueIdr || 0), 0);
  const modal = rows.reduce((s, r) => s + (r.p.costIdr || 0), 0);
  const aset = Object.fromEntries(rows.filter(r => r.p.units).map(r => [r.a.id, Math.round(r.p.valueIdr)]));
  const key = `${today()}|${Math.round(invest)}|${Math.round(modal)}`;
  if (key === lastKey) return;
  lastKey = key;
  const { error } = await sb.from('review_snapshots').upsert(
    { user_id: state.me.id, tanggal: today(), invest: Math.round(invest), modal: Math.round(modal), aset, updated_at: new Date().toISOString() },
    { onConflict: 'user_id,tanggal' });
  if (error) lastKey = '';   // tabel belum ada (16_review.sql) → coba lagi lain kali
}
