import { sb } from './supabase.js';

let usdIdr = null;
// Kurs per 1 USD untuk mata uang tampilan lain (Taiwan Dollar & Renminbi)
export const VIEW_CUR = {
  IDR: { label: 'IDR', name: 'Rupiah' },
  USD: { label: 'USD', name: 'US Dollar' },
  TWD: { label: 'NT$ TWD', name: 'Taiwan Dollar' },
  CNY: { label: '¥ RMB', name: 'Renminbi' }
};
const perUsd = {};     // { TWD: 32.1, CNY: 7.2 }
let loading = null;

// Ambil kurs USD→IDR: pakai cache DB hari ini, kalau belum ada fetch API publik lalu simpan
// Kurs USD→IDR (+ TWD & CNY): pakai cache DB hari ini, kalau belum lengkap fetch API publik lalu simpan
export function getUsdIdr() {
  if (usdIdr && perUsd.TWD && perUsd.CNY) return Promise.resolve(usdIdr);
  return (loading ??= loadRates().finally(() => { loading = null; }));
}

async function loadRates() {
  const today = new Date().toISOString().slice(0, 10);
  const pairs = ['USDIDR', 'USDTWD', 'USDCNY'];
  const { data } = await sb.from('fx_rates').select('pair,rate,tanggal').in('pair', pairs)
    .order('tanggal', { ascending: false }).limit(30);
  const latest = {};
  (data || []).forEach(r => { if (!latest[r.pair]) latest[r.pair] = r; });
  const apply = () => {
    if (latest.USDIDR) usdIdr = Number(latest.USDIDR.rate);
    if (latest.USDTWD) perUsd.TWD = Number(latest.USDTWD.rate);
    if (latest.USDCNY) perUsd.CNY = Number(latest.USDCNY.rate);
  };
  if (pairs.every(p => latest[p]?.tanggal === today)) { apply(); return usdIdr; }

  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD');
    const j = await r.json();
    const rows = pairs.map(p => ({ tanggal: today, pair: p, rate: j?.rates?.[p.slice(3)] })).filter(x => x.rate);
    if (rows.length) {
      rows.forEach(x => { latest[x.pair] = x; });
      sb.from('fx_rates').upsert(rows).then(() => {}, () => {});
    }
  } catch (e) { console.warn('Gagal ambil kurs', e); }
  apply();
  return (usdIdr ||= 16000); // fallback
}

// Harga crypto dari CoinGecko dalam USD & IDR. → { bitcoin: { usd, idr } }
export async function getCryptoPrices(ids) {
  if (!ids.length) return {};
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd,idr`);
  const j = await r.json();
  return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, { usd: v.usd, idr: v.idr }]));
}

// Harga crypto (USD) dari CoinGecko. ids: ['bitcoin','ethereum']
export async function getCryptoUsd(ids) {
  if (!ids.length) return {};
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd`);
  const j = await r.json();
  return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, v.usd]));
}

const fmtIdr = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const fmtUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

const fmtTwd = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const fmtCny = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Format nilai IDR sesuai pilihan tampilan user (IDR / USD / TWD / CNY)
export function money(idr, view = 'IDR') {
  if (view === 'USD' && usdIdr) return fmtUsd.format(idr / usdIdr);
  if ((view === 'TWD' || view === 'CNY') && usdIdr && perUsd[view]) {
    const v = idr / usdIdr * perUsd[view], neg = v < 0 ? '-' : '';
    return view === 'TWD' ? `${neg}NT$ ${fmtTwd.format(Math.abs(v))}` : `${neg}¥ ${fmtCny.format(Math.abs(v))}`;
  }
  return fmtIdr.format(idr);
}
// Kurs untuk ditampilkan: berapa Rupiah per 1 unit mata uang
export const idrPer = cur => cur === 'USD' ? usdIdr : perUsd[cur] && usdIdr ? usdIdr / perUsd[cur] : null;

export const getRate = () => usdIdr;

// Cari koin di CoinGecko → [{ id, name, symbol, thumb }]
export async function searchCoins(q) {
  const r = await fetch(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(q)}`);
  const j = await r.json();
  return (j.coins || []).slice(0, 8).map(c => ({ id: c.id, name: c.name, symbol: c.symbol, thumb: c.thumb }));
}
