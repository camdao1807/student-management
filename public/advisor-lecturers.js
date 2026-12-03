/* Tab "Quản lý giảng viên" của trang advisor-classe-sections.html.
   Đặt trong IIFE để không đụng các biến toàn cục (API, $, state...) của advisor-classe-sections.js. */
(function () {
  'use strict';

  const API = '/lecturers';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
  const ST = { active: 'Đang phụ trách', upcoming: 'Sắp bắt đầu', ended: 'Đã kết thúc' };
  const COLORS = [['#fef3c7', '#b45309'], ['#dbeafe', '#1d4ed8'], ['#dcfce7', '#15803d'], ['#fce7f3', '#be185d'], ['#ede9fe', '#6d28d9']];
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const CODE_RE = /^[A-Za-z0-9._-]{1,30}$/;
  const ini = (n) => { const w = String(n).trim().split(/\s+/); return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
  const colorOf = (code) => COLORS[[...String(code)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  const schedule = (s) => {
    if (!s.dayOfWeek) return '—';
    const day = Number(s.dayOfWeek) === 8 ? 'Chủ nhật' : `Thứ ${s.dayOfWeek}`;
    return s.startPeriod && s.endPeriod ? `${day}, tiết ${s.startPeriod}-${s.endPeriod}` : day;
  };

  const state = { page: 1, limit: 10, search: '', status: '', advising: '', total: 0, totalPages: 1 };
  let rows = [];
  let editing = null;      // giảng viên đang sửa (null = thêm mới)
  let codeLocked = false;  // đã có tài khoản thì không đổi mã
  let timer, checkTimer, checkSeq = 0, searchTimer;
  const taken = { code: false, email: false };

  const pane = $('tabLec');
  const tabBtn = document.querySelector('.av-tab[data-tab="emp"]');
  if (!pane || !tabBtn) return; // chưa thêm HTML của tab thì bỏ qua, không làm hỏng trang

  /* ---------- Tiện ích ---------- */
  async function api(url, opt = {}) {
    const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opt });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join('; ') : data.message || `Lỗi ${res.status}`);
    return data;
  }
  function toast(msg, ok = true) {
    const t = $('toast');
    if (!t) return alert(msg);
    t.textContent = msg;
    t.style.background = ok ? 'var(--ok)' : 'var(--err)';
    t.style.display = 'block';
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (t.style.display = 'none'), 3500);
  }
  const openModal = (id) => $(id).classList.add('show');
  const closeModal = (id) => $(id).classList.remove('show');

  /* ---------- Dựng giao diện (chèn bằng JS để HTML chỉ cần thêm vài dòng) ---------- */
  const ICON = {
    users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5a3 3 0 0 1 0 6M21 20c0-2.5-1.5-4.6-3.5-5.5"/></svg>',
    ok: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M17 11l2 2 4-4"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    cvht: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7 19c.8-2.3 2.6-3.5 5-3.5s4.2 1.2 5 3.5"/></svg>',
  };
  const card = (key, color, label, icon) => `
    <div class="av-card" data-f="${key}" style="--c:${color}">
      <div class="av-ctop"><span class="av-lbl">${label}</span><span class="av-ico">${icon}</span></div>
      <div class="av-num"><b id="ls_${key}">0</b> <span>GV</span></div>
      <div class="av-sub" id="ls_${key}Sub"></div><i class="av-line" id="lb_${key}"></i>
    </div>`;

  pane.innerHTML = `
    <div class="av-stats">
      ${card('total', '#2563eb', 'TỔNG GIẢNG VIÊN', ICON.users)}
      ${card('active', '#16a34a', 'ĐANG HOẠT ĐỘNG', ICON.ok)}
      ${card('locked', '#dc2626', 'ĐÃ KHÓA', ICON.lock)}
      ${card('advising', '#7c3aed', 'ĐANG LÀM CVHT', ICON.cvht)}
    </div>
    <div class="av-panel">
      <div class="av-tools">
        <input id="lecQ" placeholder="Tìm theo mã GV, họ tên, email...">
        <select id="lecStatus"><option value="">Trạng thái: Tất cả</option><option value="active">Đang hoạt động</option><option value="locked">Đã khóa</option></select>
        <select id="lecAdv"><option value="">CVHT: Tất cả</option><option value="yes">Đang làm CVHT</option><option value="no">Chưa phân công</option></select>
        <button id="lecReset" class="av-reset" title="Đặt lại"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5"/></svg></button>
      </div>
      <div class="lec-chips" id="lecChips"></div>
      <div style="overflow-x:auto"><table class="av-table"><thead><tr>
        <th>STT</th><th>MÃ GV</th><th>GIẢNG VIÊN</th><th>LỚP CVHT</th><th>TÀI KHOẢN</th><th>TRẠNG THÁI</th><th></th>
      </tr></thead><tbody id="lecRows"></tbody></table></div>
      <div class="lec-pager"><span id="lecInfo"></span><div class="lec-pg" id="lecPg"></div></div>
    </div>`;

  document.body.insertAdjacentHTML('beforeend', `
    <div class="overlay" id="mLec"><form class="modal" id="lecForm" novalidate>
      <h2 id="lecTitle">Thêm giảng viên</h2>
      <div class="grid">
        <label class="field full">Mã giảng viên *<input id="lecCode" maxlength="30" autocomplete="off" placeholder="VD: GV071"><span class="lec-hint" id="lecCodeHint"></span></label>
        <label class="field full">Họ và tên *<input id="lecName" maxlength="150" autocomplete="off"><span class="lec-hint" id="lecNameHint"></span></label>
        <label class="field full">Email *<input id="lecEmail" type="email" maxlength="150" autocomplete="off" placeholder="ten@example.com"><span class="lec-hint" id="lecEmailHint"></span></label>
      </div>
      <div class="err-box" id="lecErr"></div>
      <div class="modal-actions"><button type="button" data-lec-close>Hủy</button><button type="submit" class="primary" id="lecSave">Lưu</button></div>
    </form></div>
    <div class="overlay" id="mLecView"><div class="modal lec-wide">
      <h2>Chi tiết giảng viên</h2><div id="lecViewBody"></div>
      <div class="modal-actions"><button type="button" data-lec-close>Đóng</button></div>
    </div></div>`);
  document.querySelectorAll('[data-lec-close]').forEach((b) => b.addEventListener('click', () => b.closest('.overlay').classList.remove('show')));

  /* ---------- Thống kê ---------- */
  async function loadStats() {
    try {
      const s = await api(`${API}/stats`);
      const pct = (n) => (s.total ? Math.round((n / s.total) * 1000) / 10 : 0);
      [['total', s.total, 100], ['active', s.active, pct(s.active)], ['locked', s.locked, pct(s.locked)], ['advising', s.advising, pct(s.advising)]].forEach(([k, n, p]) => {
        $('ls_' + k).textContent = n;
        $('lb_' + k).style.width = p + '%';
        $('ls_' + k + 'Sub').innerHTML = k === 'total' ? 'Toàn bộ giảng viên' : `<b>${p}%</b> Tỷ lệ trên tổng`;
      });
    } catch (_) { /* thẻ thống kê lỗi thì để nguyên, danh sách vẫn dùng được */ }
  }

  /* ---------- Danh sách ---------- */
  async function load() {
    const p = new URLSearchParams({ page: state.page, limit: state.limit });
    ['search', 'status', 'advising'].forEach((k) => state[k] && p.set(k, state[k]));
    renderChips();
    try {
      const res = await api(`${API}?${p}`);
      rows = res.items;
      state.total = res.total;
      state.totalPages = Math.max(1, Math.ceil(res.total / state.limit));
      if (state.page > state.totalPages) { state.page = state.totalPages; return load(); }
      renderRows();
    } catch (e) { toast(e.message, false); }
  }

  function renderRows() {
    const off = (state.page - 1) * state.limit;
    $('lecRows').innerHTML = rows.length ? rows.map((r, i) => {
      const [bg, fg] = colorOf(r.code);
      return `<tr>
        <td>${String(off + i + 1).padStart(2, '0')}</td>
        <td><span class="av-code">${esc(r.code)}</span></td>
        <td><div class="av-who"><span class="av-ava" style="background:${bg};color:${fg}">${esc(ini(r.name))}</span><div><b>${esc(r.name)}</b><small>${esc(r.email)}</small></div></div></td>
        <td>${r.advisingCount ? `<b>${r.advisingCount}</b> lớp` : '<span class="lec-muted">Chưa phân công</span>'}</td>
        <td><span class="lec-pill ${r.hasAccount ? 'ok' : 'none'}">${r.hasAccount ? 'Đã có' : 'Chưa có'}</span></td>
        <td><span class="av-st ${r.isActive ? 's-active' : 'lec-locked'}">${r.isActive ? 'Đang hoạt động' : 'Đã khóa'}</span></td>
        <td class="av-act">
          <button class="sm" data-act="view" data-id="${r.id}">Chi tiết</button>
          <button class="sm" data-act="edit" data-id="${r.id}">Sửa</button>
          ${r.isActive
            ? `<button class="sm lec-danger" data-act="lock" data-id="${r.id}">Khóa</button>`
            : `<button class="sm" data-act="unlock" data-id="${r.id}">Mở khóa</button>`}
        </td></tr>`;
    }).join('') : '<tr><td colspan="7" class="empty">Không có giảng viên nào khớp bộ lọc.</td></tr>';

    const from = rows.length ? off + 1 : 0;
    $('lecInfo').textContent = `Hiển thị ${from} - ${off + rows.length} trong tổng số ${state.total} giảng viên`;
    renderPager();
  }

  // Nút số dạng ‹ 1 2 3 › giống trang quản lý sinh viên
  function renderPager() {
    const box = $('lecPg'), tp = state.totalPages;
    if (tp <= 1) { box.innerHTML = ''; return; }
    const b = (label, page, dis = false, on = false) => `<button type="button" class="${on ? 'on' : ''}" ${dis ? 'disabled' : ''} data-page="${page}">${label}</button>`;
    let html = b('‹', state.page - 1, state.page === 1);
    for (let i = Math.max(1, state.page - 2); i <= Math.min(tp, state.page + 2); i++) html += b(i, i, false, i === state.page);
    html += b('›', state.page + 1, state.page === tp);
    box.innerHTML = html;
  }

  const FILTER_LABEL = {
    status: { active: 'Đang hoạt động', locked: 'Đã khóa' },
    advising: { yes: 'Đang làm CVHT', no: 'Chưa phân công' },
  };
  function renderChips() {
    const items = [];
    if (state.search) items.push(['search', `Từ khóa: ${state.search}`]);
    if (state.status) items.push(['status', `Trạng thái: ${FILTER_LABEL.status[state.status]}`]);
    if (state.advising) items.push(['advising', `CVHT: ${FILTER_LABEL.advising[state.advising]}`]);
    $('lecChips').innerHTML = items.length
      ? 'Bộ lọc đang áp dụng: ' + items.map(([k, t]) => `<span class="lec-chip">${esc(t)} <button type="button" data-clear="${k}" aria-label="Bỏ bộ lọc">×</button></span>`).join('')
        + `<button type="button" class="lec-clear" id="lecClearAll">Xóa tất cả (${items.length})</button>`
      : '';
  }
  function syncControls() { $('lecQ').value = state.search; $('lecStatus').value = state.status; $('lecAdv').value = state.advising; }
  function setFilter(patch) { Object.assign(state, patch, { page: 1 }); syncControls(); load(); }

  /* ---------- Thêm / sửa ---------- */
  const vals = () => ({ code: $('lecCode').value.trim(), name: $('lecName').value.replace(/\s+/g, ' ').trim(), email: $('lecEmail').value.trim() });
  function localErrors(v) {
    const e = {};
    if (!v.code) e.code = 'Vui lòng nhập mã giảng viên';
    else if (!CODE_RE.test(v.code)) e.code = 'Mã chỉ gồm chữ, số và các ký tự . _ - (tối đa 30 ký tự)';
    if (!v.name) e.name = 'Vui lòng nhập họ tên';
    if (!v.email) e.email = 'Vui lòng nhập email';
    else if (!EMAIL_RE.test(v.email)) e.email = 'Email không đúng định dạng';
    return e;
  }
  function setHint(field, text, kind) {
    const id = 'lec' + field[0].toUpperCase() + field.slice(1);
    $(id + 'Hint').textContent = text || '';
    $(id + 'Hint').className = 'lec-hint ' + (kind || '');
    $(id).classList.toggle('lec-invalid', kind === 'err');
  }
  function showErrors(e) {
    ['code', 'name', 'email'].forEach((f) => { if (e[f]) setHint(f, e[f], 'err'); });
  }

  // Báo trùng mã / email ngay khi nhập (bỏ qua chính giảng viên đang sửa)
  async function checkRemote() {
    const v = vals(), e = localErrors(v), seq = ++checkSeq;
    const p = new URLSearchParams();
    if (!e.code && !codeLocked) p.set('code', v.code);
    if (!e.email) p.set('email', v.email);
    if (editing) p.set('excludeId', editing.id);
    if (!p.has('code') && !p.has('email')) return;
    try {
      const r = await api(`${API}/check?${p}`);
      if (seq !== checkSeq) return;
      if (p.has('code')) { taken.code = r.codeTaken; setHint('code', r.codeTaken ? 'Mã giảng viên đã tồn tại' : 'Mã này có thể sử dụng', r.codeTaken ? 'err' : 'ok'); }
      if (p.has('email')) { taken.email = r.emailTaken; setHint('email', r.emailTaken ? 'Email đã được dùng cho giảng viên khác' : 'Email này có thể sử dụng', r.emailTaken ? 'err' : 'ok'); }
    } catch (_) { /* không kiểm tra được thì để backend báo khi lưu */ }
  }
  function onInput(field) {
    taken[field] = false;
    const e = localErrors(vals());
    if (e[field]) setHint(field, field === 'name' ? e.name : (vals()[field] ? e[field] : ''), vals()[field] ? 'err' : '');
    else setHint(field, '', '');
    $('lecErr').style.display = 'none';
    clearTimeout(checkTimer);
    if (field !== 'name') checkTimer = setTimeout(checkRemote, 350);
  }

  function openForm(emp) {
    editing = emp || null;
    codeLocked = !!(emp && emp.hasAccount);
    taken.code = taken.email = false;
    $('lecTitle').textContent = emp ? 'Cập nhật giảng viên' : 'Thêm giảng viên';
    $('lecCode').value = emp ? emp.code : '';
    $('lecName').value = emp ? emp.name : '';
    $('lecEmail').value = emp ? emp.email : '';
    $('lecCode').disabled = codeLocked;
    ['code', 'name', 'email'].forEach((f) => setHint(f, '', ''));
    if (codeLocked) setHint('code', 'Giảng viên đã có tài khoản đăng nhập nên không đổi được mã', '');
    $('lecErr').style.display = 'none';
    openModal('mLec');
    (codeLocked ? $('lecName') : $('lecCode')).focus();
  }

  $('lecForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = vals(), e = localErrors(v);
    if (Object.keys(e).length) return showErrors(e);
    if (taken.code || taken.email) return toast('Mã hoặc email đã tồn tại, vui lòng kiểm tra lại', false);
    $('lecSave').disabled = true;
    try {
      await api(editing ? `${API}/${editing.id}` : API, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({ employeeCode: v.code, fullName: v.name, email: v.email }),
      });
      closeModal('mLec');
      toast(editing ? 'Đã cập nhật giảng viên' : 'Đã thêm giảng viên');
      await Promise.all([load(), loadStats()]);
    } catch (err) { $('lecErr').textContent = err.message; $('lecErr').style.display = 'block'; }
    finally { $('lecSave').disabled = false; }
  });
  $('lecCode').addEventListener('input', () => onInput('code'));
  $('lecName').addEventListener('input', () => onInput('name'));
  $('lecEmail').addEventListener('input', () => onInput('email'));

  /* ---------- Chi tiết ---------- */
  async function openDetail(id) {
    try {
      const d = await api(`${API}/${id}`);
      const [bg, fg] = colorOf(d.code);
      const item = (label, value) => `<div class="lec-d-item"><span>${label}</span><b>${value || '—'}</b></div>`;
      const adv = (list, empty) => list.length ? list.map((a) => `
        <li><div><b>${esc(a.classCode)}</b> <span class="lec-muted">${esc(a.className)}</span><small>${fmt(a.startDate)} → ${a.endDate ? fmt(a.endDate) : 'hiện tại'} · ${a.studentCount} SV</small></div>
        <span class="av-st s-${a.status}">${ST[a.status]}</span></li>`).join('') : `<li class="lec-empty">${empty}</li>`;
      const current = d.advising.filter((a) => a.status !== 'ended');
      const past = d.advising.filter((a) => a.status === 'ended');

      $('lecViewBody').innerHTML = `
        <div class="lec-d-hero"><span class="av-ava lec-d-ava" style="background:${bg};color:${fg}">${esc(ini(d.name))}</span>
          <div><div class="lec-d-name">${esc(d.name)}</div>
          <span class="av-code">${esc(d.code)}</span> <span class="av-st ${d.isActive ? 's-active' : 'lec-locked'}">${d.isActive ? 'Đang hoạt động' : 'Đã khóa'}</span></div></div>

        <div class="lec-d-sec">Thông tin cá nhân & tài khoản</div>
        <div class="lec-d-grid">
          ${item('Mã giảng viên', esc(d.code))}
          ${item('Họ và tên', esc(d.name))}
          ${item('Email', esc(d.email))}
          ${item('Tài khoản đăng nhập', d.account ? esc(d.account.username) : '<span class="lec-muted">Chưa có tài khoản</span>')}
          ${item('Trạng thái tài khoản', d.account ? (d.account.isActive ? 'Đang hoạt động' : 'Đã khóa') : '')}
          ${item('Ngày tạo tài khoản', d.account ? fmt(d.account.createdAt) : '')}
        </div>

        <div class="lec-d-sec">Cố vấn học tập (CVHT)</div>
        <div class="lec-d-sub">Đang phụ trách và sắp bắt đầu</div>
        <ul class="lec-list">${adv(current, 'Hiện không phụ trách lớp nào.')}</ul>
        <div class="lec-d-sub">Lịch sử các lớp đã từng phụ trách</div>
        <ul class="lec-list">${adv(past, 'Chưa có phân công nào đã kết thúc.')}</ul>

        <div class="lec-d-sec">Lớp học phần đang giảng dạy</div>
        ${d.sections.length ? `<div style="overflow-x:auto"><table class="av-table lec-mini"><thead><tr><th>LỚP HỌC PHẦN</th><th>MÔN HỌC</th><th>LỊCH HỌC</th><th>PHÒNG</th><th>SĨ SỐ</th></tr></thead><tbody>
          ${d.sections.map((s) => `<tr><td><span class="av-code">${esc(s.sectionCode)}</span></td><td>${esc(s.subjectCode)} - ${esc(s.subjectName)}</td><td>${esc(schedule(s))}</td><td>${esc(s.room || '—')}</td><td>${s.studentCount} SV</td></tr>`).join('')}
        </tbody></table></div>` : '<ul class="lec-list"><li class="lec-empty">Chưa được phân công lớp học phần nào.</li></ul>'}`;
      openModal('mLecView');
    } catch (e) { toast(e.message, false); }
  }

  /* ---------- Khóa / mở khóa ---------- */
  async function setActive(r, lock) {
    const msg = lock
      ? `Khóa giảng viên ${r.name}?\nTài khoản đăng nhập (nếu có) cũng bị khóa. Lịch sử phân công vẫn được giữ.`
      : `Mở khóa giảng viên ${r.name}? Tài khoản đăng nhập (nếu có) sẽ hoạt động lại.`;
    if (!confirm(msg)) return;
    try {
      await api(`${API}/${r.id}/${lock ? 'lock' : 'unlock'}`, { method: 'PATCH', body: '{}' });
      toast(lock ? 'Đã khóa giảng viên' : 'Đã mở khóa giảng viên');
      await Promise.all([load(), loadStats()]);
    } catch (e) { toast(e.message, false); }
  }

  /* ---------- Sự kiện ---------- */
  $('lecRows').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const r = rows.find((x) => String(x.id) === b.dataset.id); if (!r) return;
    if (b.dataset.act === 'view') openDetail(r.id);
    else if (b.dataset.act === 'edit') openForm(r);
    else setActive(r, b.dataset.act === 'lock');
  });
  $('lecPg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-page]'); if (!b || b.disabled) return;
    state.page = Number(b.dataset.page); load();
  });
  $('lecQ').addEventListener('input', (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => setFilter({ search: e.target.value.trim() }), 300); });
  $('lecStatus').addEventListener('change', (e) => setFilter({ status: e.target.value }));
  $('lecAdv').addEventListener('change', (e) => setFilter({ advising: e.target.value }));
  $('lecReset').addEventListener('click', () => setFilter({ search: '', status: '', advising: '' }));
  $('lecChips').addEventListener('click', (e) => {
    if (e.target.id === 'lecClearAll') return setFilter({ search: '', status: '', advising: '' });
    const b = e.target.closest('[data-clear]'); if (b) setFilter({ [b.dataset.clear]: '' });
  });
  pane.querySelectorAll('.av-card[data-f]').forEach((c) => (c.onclick = () => {
    const f = c.dataset.f;
    setFilter({ search: '', status: f === 'active' || f === 'locked' ? f : '', advising: f === 'advising' ? 'yes' : '' });
  }));
  $('btnAddLec').addEventListener('click', () => openForm(null));

  /* ---------- Chuyển tab ---------- */
  const h1 = document.querySelector('.av-title h1');
  const sub = document.querySelector('.av-title p');
  const orig = { h1: h1 && h1.textContent, sub: sub && sub.textContent };

  function apply(isLec) {
    tabBtn.classList.toggle('on', isLec);
    if (isLec) document.querySelectorAll('.av-pane').forEach((p) => { p.hidden = p !== pane; });
    else pane.hidden = true;
    if (h1) h1.textContent = isLec ? 'Quản lý giảng viên' : orig.h1;
    if (sub) sub.textContent = isLec ? 'Quản lý hồ sơ giảng viên, tài khoản đăng nhập và tình trạng phụ trách lớp.' : orig.sub;
    $('btnAddLec').hidden = !isLec;
    if ($('btnAdd')) $('btnAdd').hidden = isLec;
    if ($('btnExport')) $('btnExport').hidden = isLec;
    if (isLec) { loadStats(); load(); }
  }
  // setTimeout để chạy SAU bộ xử lý chuyển tab sẵn có của advisor-substitute.js
  document.querySelectorAll('.av-tab').forEach((b) => b.addEventListener('click', () => setTimeout(() => apply(b === tabBtn), 0)));
})();