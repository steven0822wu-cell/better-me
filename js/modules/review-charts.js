// Grafik SVG ringan untuk halaman Review & infografis (tanpa library)
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shortN = n => { const a = Math.abs(n), s = n < 0 ? '−' : '';
  return s + (a >= 1e9 ? (a / 1e9).toFixed(1).replace('.', ',') + 'M' : a >= 1e6 ? (a / 1e6).toFixed(1).replace('.', ',') + 'jt' : a >= 1e3 ? Math.round(a / 1e3) + 'rb' : Math.round(a)); };
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

// Batang berkelompok: cats = ['Jul', …], series = [{ name, color, values: [] }]
export function groupedBars({ cats, series, height = 220, fmt = shortN, ink = 'currentColor', grid = 'rgba(127,127,127,.22)', highlight = -1 }) {
  const W = 640, H = height, L = 44, R = 8, T = 14, B = 26;
  const max = niceMax(Math.max(0, ...series.flatMap(s => s.values)));
  const cw = (W - L - R) / cats.length, n = series.length;
  const bw = Math.min(26, (cw - 14) / n), gap = 3;
  const y = v => T + (H - T - B) * (1 - v / max);
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4, yy = y(v);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${grid}" ${i ? 'stroke-dasharray="3 4"' : ''}/>`
      + `<text x="${L - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="${ink}" opacity=".6">${fmt(v)}</text>`;
  }
  cats.forEach((c, i) => {
    const x0 = L + cw * i + (cw - (bw * n + gap * (n - 1))) / 2;
    if (i === highlight) g += `<rect x="${L + cw * i + 2}" y="${T - 6}" width="${cw - 4}" height="${H - T - B + 6}" rx="8" fill="${grid}" opacity=".45"/>`;
    series.forEach((s, k) => {
      const v = Math.max(0, s.values[i] || 0), x = x0 + k * (bw + gap), yy = y(v), h = Math.max(v ? 2 : 0, H - B - yy);
      const r = Math.min(4, bw / 2, h);
      // ujung atas membulat, menempel ke garis dasar
      g += `<path d="M${x},${H - B} V${H - B - h + r} Q${x},${H - B - h} ${x + r},${H - B - h} H${x + bw - r} Q${x + bw},${H - B - h} ${x + bw},${H - B - h + r} V${H - B} Z" fill="${s.color}"><title>${esc(c)} · ${esc(s.name)}: ${esc(fmt(v))}</title></path>`;
    });
    g += `<text x="${L + cw * i + cw / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="${ink}" ${i === highlight ? 'font-weight="700"' : 'opacity=".75"'}>${esc(c)}</text>`;
  });
  return `<svg class="rc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.name).join(' vs '))}">${g}</svg>`
    + `<div class="rc-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}

// Donat: items = [{ label, value, color }]
export function donut({ items, size = 180, thick = 26, center = '', sub = '', ink = 'currentColor', fmt = shortN, legend = true }) {
  const tot = items.reduce((a, b) => a + Math.max(0, b.value), 0);
  const r = (size - thick) / 2, c = size / 2, C = 2 * Math.PI * r;
  let off = 0, arcs = '';
  if (!tot) arcs = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="rgba(127,127,127,.25)" stroke-width="${thick}"/>`;
  items.filter(x => x.value > 0).forEach(x => {
    const len = x.value / tot * C, gap = items.length > 1 ? Math.min(2, len / 3) : 0;
    arcs += `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${x.color}" stroke-width="${thick}" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 ${c} ${c})"><title>${esc(x.label)}: ${esc(fmt(x.value))} (${Math.round(x.value / tot * 100)}%)</title></circle>`;
    off += len;
  });
  const svg = `<svg class="rc-donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img">${arcs}
    ${center ? `<text x="${c}" y="${c + (sub ? -2 : 5)}" text-anchor="middle" font-size="${size / 9}" font-weight="800" fill="${ink}">${esc(center)}</text>` : ''}
    ${sub ? `<text x="${c}" y="${c + size / 9}" text-anchor="middle" font-size="${size / 16}" fill="${ink}" opacity=".65">${esc(sub)}</text>` : ''}</svg>`;
  if (!legend) return svg;
  return `<div class="rc-donut-wrap">${svg}<ul class="rc-dleg">${items.filter(x => x.value > 0).map(x => `
    <li><i style="background:${x.color}"></i><span>${esc(x.label)}</span><b>${tot ? Math.round(x.value / tot * 100) : 0}%</b><small>${esc(fmt(x.value))}</small></li>`).join('')}</ul></div>`;
}

// Cincin persen kecil
export function ring(pctV, { size = 96, thick = 10, color = 'currentColor', track = 'rgba(127,127,127,.22)', label = '', ink = 'currentColor' } = {}) {
  const r = (size - thick) / 2, c = size / 2, C = 2 * Math.PI * r, p = pctV == null ? 0 : Math.max(0, Math.min(100, pctV));
  return `<svg class="rc-ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(label)} ${Math.round(p)}%">
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${track}" stroke-width="${thick}"/>
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="${thick}" stroke-linecap="round" stroke-dasharray="${C * p / 100} ${C}" transform="rotate(-90 ${c} ${c})"/>
    <text x="${c}" y="${c + size / 14}" text-anchor="middle" font-size="${size / 4.2}" font-weight="800" fill="${ink}">${pctV == null ? '–' : Math.round(pctV) + '%'}</text></svg>`;
}

// Garis/area: points = [{ label, value }], bisa 2 seri
export function lineChart({ cats, series, height = 200, fmt = shortN, ink = 'currentColor', grid = 'rgba(127,127,127,.22)' }) {
  const W = 640, H = height, L = 44, R = 12, T = 14, B = 26;
  const all = series.flatMap(s => s.values.filter(v => v != null));
  const mn = Math.min(0, ...all), max = niceMax(Math.max(...all, 1));
  const x = i => L + (cats.length === 1 ? (W - L - R) / 2 : (W - L - R) * i / (cats.length - 1));
  const y = v => T + (H - T - B) * (1 - (v - mn) / (max - mn));
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = mn + (max - mn) * i / 4, yy = y(v);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${grid}" ${i ? 'stroke-dasharray="3 4"' : ''}/><text x="${L - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="${ink}" opacity=".6">${fmt(v)}</text>`; }
  series.forEach(s => {
    const pts = s.values.map((v, i) => v == null ? null : [x(i), y(v)]).filter(Boolean);
    if (!pts.length) return;
    if (s.area) g += `<path d="M${pts[0][0]},${y(mn)} ${pts.map(p => `L${p[0]},${p[1]}`).join(' ')} L${pts[pts.length - 1][0]},${y(mn)} Z" fill="${s.color}" opacity=".14"/>`;
    g += `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" ${s.dash ? 'stroke-dasharray="5 5"' : ''}/>`;
    s.values.forEach((v, i) => { if (v == null) return;
      g += `<circle cx="${x(i)}" cy="${y(v)}" r="4.5" fill="${s.color}" stroke="var(--rc-bg, #fff)" stroke-width="2"><title>${esc(cats[i])} · ${esc(s.name)}: ${esc(fmt(v))}</title></circle>`; });
  });
  cats.forEach((c, i) => { g += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="${ink}" opacity=".75">${esc(c)}</text>`; });
  return `<svg class="rc-svg" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`
    + (series.length > 1 ? `<div class="rc-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '');
}

// Batang horizontal (HTML)
export function hBars(items, { fmtV = v => v, color = 'var(--primary)', max } = {}) {
  const mx = max ?? Math.max(1, ...items.map(i => i.value));
  return `<ul class="rc-hbars">${items.map(i => `<li><span class="rc-hl">${esc(i.label)}</span>
    <span class="rc-ht"><i style="width:${Math.max(0, Math.min(100, i.value / mx * 100))}%;background:${i.color || color}"></i></span><b>${esc(fmtV(i.value))}</b></li>`).join('')}</ul>`;
}

export const PAL = ['#2a78d6', '#eb6834', '#1f9e89', '#b453c4', '#d9a400', '#7a8794'];
export const C_IN = '#1f9e89', C_OUT = '#eb6834', C_INV = '#2a78d6', C_KAS = '#9aa5b1';
export { shortN };
