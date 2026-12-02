import { sb } from '../supabase.js';
import { state } from '../state.js';
import { THEMES, applyTheme } from '../theme.js';
import { logout } from '../auth.js';
import { toast } from '../ui.js';
import { fxEnabled, setFx, sticker } from '../fx.js';
import { renderNotif } from './settings-notif.js';
import { VIEW_CUR, getUsdIdr, idrPer } from '../currency.js';
import { renderAccount, renderPersonel } from './settings-personel.js';

// Pengaturan selalu milik user login sendiri (tidak terpengaruh mode pantau)
export default {
  render(el) {
    const me = state.me;
    el.innerHTML = `
      <h1 class="page-title">Pengaturan</h1>

      <section class="card" id="personel-sec" hidden></section>

      <section class="card">
        <h2>Tema</h2>
        <p class="muted">Tema kamu sendiri — tiap akun punya pilihannya sendiri.</p>
        <div class="theme-grid">
          ${THEMES.map(t => `
            <button class="theme-opt ${me.theme === t.id ? 'active' : ''}" data-theme-id="${t.id}">
              <span class="swatch" data-theme="${t.id}">
                <i class="sw-bg"></i><i class="sw-primary"></i><i class="sw-accent"></i>
              </span>
              <span class="theme-name">${t.emoji} ${t.nama}</span>
              <span class="theme-desc">${t.desc}</span>
            </button>`).join('')}
        </div>
      </section>

      <section class="card notif-card" id="notif-sec"></section>

      <section class="card">
        <h2>Animasi & stiker</h2>
        <label class="switch">
          <span>Efek animasi, stiker & partikel latar<br><span class="muted small">Matikan kalau HP terasa berat</span></span>
          <input type="checkbox" id="fx-toggle" ${fxEnabled() ? 'checked' : ''}>
        </label>
      </section>

      <section class="card">
        <h2>Tampilan mata uang</h2>
        <div class="seg">
          ${Object.entries(VIEW_CUR).map(([c, v]) => `
            <button class="${me.currency_view === c ? 'active' : ''}" data-cur="${c}" title="${v.name}">${v.label}</button>`).join('')}
        </div>
        <p class="muted small">Data tetap disimpan dalam IDR, hanya tampilannya yang dikonversi. <span id="cur-rate"></span></p>
      </section>

      <section class="card" id="account-sec"></section>`;
    renderAccount(el.querySelector('#account-sec'));
    renderPersonel(el.querySelector('#personel-sec'));

    el.querySelectorAll('[data-theme-id]').forEach(b => b.onclick = async () => {
      const id = b.dataset.themeId;
      applyTheme(id);
      const r = b.getBoundingClientRect();
      setTimeout(() => sticker(null, r.left + r.width / 2, r.top), 50);
      await save({ theme: id });
      el.querySelectorAll('.theme-opt').forEach(x => x.classList.toggle('active', x === b));
    });

    const showRate = async () => {
      await getUsdIdr();
      const c = state.me.currency_view, r = idrPer(c), box = el.querySelector('#cur-rate');
      if (box) box.textContent = c !== 'IDR' && r ? `Kurs hari ini: 1 ${c === 'CNY' ? 'RMB' : c} = Rp ${Math.round(r).toLocaleString('id-ID')}` : '';
    };
    showRate();
    el.querySelectorAll('[data-cur]').forEach(b => b.onclick = async () => {
      await getUsdIdr();
      const res = await save({ currency_view: b.dataset.cur });
      if (res === false) return;
      el.querySelectorAll('[data-cur]').forEach(x => x.classList.toggle('active', x === b));
      showRate();
    });

    el.querySelector('#fx-toggle').onchange = e => {
      setFx(e.target.checked);
      if (e.target.checked) sticker('✨ ON');
    };

    el.querySelector('#btn-logout').onclick = logout;
    renderNotif(el.querySelector('#notif-sec'));
  }
};

async function save(patch) {
  const { error } = await sb.from('profiles').update(patch).eq('id', state.me.id);
  if (error) { toast('Gagal menyimpan: ' + (/currency_view/i.test(error.message) ? 'jalankan dulu 14_checklist_kurs.sql di Supabase' : error.message), 'error'); return false; }
  Object.assign(state.me, patch);
  toast('Tersimpan');
}
