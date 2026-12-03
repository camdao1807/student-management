const API = '/accounts';
const STUDENTS_API = '/students';
const ROLE_LABEL = { student: 'Sinh viên', advisor: 'Giảng viên', staff: 'Nhân viên', admin: 'Quản trị viên' };
const STUDY_LABEL = { studying: 'Đang học', reserved: 'Bảo lưu', dropped: 'Thôi học', graduated: 'Đã tốt nghiệp' };
// Tình trạng học tập mà tài khoản nên bị khóa
const SHOULD_LOCK = ['dropped', 'graduated'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (s) => { const d = String(s || '').slice(0, 10); return d ? d.split('-').reverse().join('/') : ''; };

let state = { page: 1, limit: 10, totalPages: 1, total: 0 };
let rows = [];
let statusMap = new Map();   // mã sinh viên -> trạng thái học tập hiện tại

async function api(url, options = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const msg = data && data.message ? (Array.isArray(data.message) ? data.message.join('\n') : data.message) : `Lỗi ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function toast(msg, ok = true) {
  const t = $('toast');
  t.textContent = msg;
  t.style.background = ok ? 'var(--ok)' : 'var(--err)';
  t.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.style.display = 'none'), 3500);
}

/* ---------- Trạng thái học tập: lấy từ API sinh viên, ghép theo mã sinh viên ---------- */
async function loadStatusMap() {
  const m = new Map();
  try {
    let page = 1, total = 1;
    do {
      const r = await api(`${STUDENTS_API}?page=${page}&limit=100`);
      r.data.forEach((s) => m.set(s.studentCode, s.currentStatus));
      total = r.meta.totalPages || 1;
      page++;
    } while (page <= total);
    statusMap = m;
  } catch (e) { toast('Không lấy được tình trạng học tập: ' + e.message, false); }
}

/** Cột + ô lọc "Học tập" chỉ hiện khi đang xem riêng vai trò Sinh viên. */
function syncStudyUI() {
  const isStudent = $('fRole').value === 'student';
  $('tbl').classList.toggle('hide-study', !isStudent);
  $('fStudentStatus').hidden = !isStudent;
  $('filters').classList.toggle('three', !isStudent);
  if (!isStudent) $('fStudentStatus').value = '';
  return isStudent;
}

/** Lấy toàn bộ tài khoản sinh viên khớp bộ lọc (dùng khi lọc theo tình trạng học tập). */
async function fetchAllAccounts(base) {
  const all = [];
  let page = 1, total = 1;
  do {
    const p = new URLSearchParams(base);
    p.set('page', page); p.set('limit', 100);
    const r = await api(`${API}?${p}`);
    all.push(...r.data);
    total = r.meta.totalPages || 1;
    page++;
  } while (page <= total);
  return all;
}

async function load() {
  const isStudent = syncStudyUI();
  const base = new URLSearchParams();
  if ($('q').value.trim()) base.set('q', $('q').value.trim());
  if ($('fRole').value) base.set('role', $('fRole').value);
  if ($('fStatus').value) base.set('status', $('fStatus').value);
  const studyFilter = isStudent ? $('fStudentStatus').value : '';

  try {
    if (isStudent) await loadStatusMap();

    if (studyFilter) {
      // Lọc theo tình trạng học tập: lấy hết rồi lọc + phân trang tại trình duyệt
      const all = await fetchAllAccounts(base);
      const filtered = all.filter((u) => statusMap.get(u.username) === studyFilter);
      state.total = filtered.length;
      state.totalPages = Math.max(1, Math.ceil(filtered.length / state.limit));
      if (state.page > state.totalPages) state.page = state.totalPages;
      rows = filtered.slice((state.page - 1) * state.limit, state.page * state.limit);
    } else {
      const p = new URLSearchParams(base);
      p.set('page', state.page); p.set('limit', state.limit);
      const res = await api(`${API}?${p}`);
      rows = res.data;
      state.total = res.meta.total;
      state.totalPages = res.meta.totalPages;
    }
    if (isStudent) rows.forEach((u) => { u.studentStatus = statusMap.get(u.username) ?? null; });
    render(isStudent);
  } catch (e) { toast(e.message, false); }
}

function studyCell(u) {
  const st = u.studentStatus;
  return st
    ? `<span class="badge b-${esc(st)}">${esc(STUDY_LABEL[st] || st)}</span>`
    : '<span class="badge b-none">Chưa có</span>';
}

function render(isStudent) {
  const me = Auth.user();
  $('tbody').innerHTML = rows.map((u) => {
    const self = me && me.username === u.username;
    const needLock = isStudent && u.isActive && SHOULD_LOCK.includes(u.studentStatus);
    return `<tr>
      <td><span class="code">${esc(u.username)}</span></td>
      <td>${esc(u.fullName) || '—'}<span class="sub">${esc(u.email || '')}</span></td>
      <td><span class="badge r-${esc(u.role)}">${esc(ROLE_LABEL[u.role] || u.role)}</span></td>
      <td class="col-study">${isStudent ? studyCell(u) : ''}</td>
      <td>
        <span class="badge ${u.isActive ? 's-on' : 's-off'}">${u.isActive ? 'Hoạt động' : 'Đã khóa'}</span>
        ${needLock ? '<span class="sub warn">Còn hoạt động — nên khóa</span>' : ''}
      </td>
      <td>${fmtDate(u.createdAt)}</td>
      <td><div class="actions">
        <button class="sm" onclick="resetPwd(${u.id})">Đặt lại MK</button>
        ${self ? '' : (u.isActive
          ? `<button class="sm danger" onclick="setActive(${u.id}, false)">Khóa</button>`
          : `<button class="sm" onclick="setActive(${u.id}, true)">Mở khóa</button>`)}
      </div></td>
    </tr>`;
  }).join('');

  $('empty').style.display = rows.length ? 'none' : 'block';
  const start = (state.page - 1) * state.limit;
  $('info').textContent = `Hiển thị ${rows.length ? start + 1 : 0} - ${start + rows.length} trong tổng số ${state.total} tài khoản`;

  const tp = state.totalPages;
  const b = (label, page, dis = false, on = false) =>
    `<button class="sm ${on ? 'primary' : ''}" ${dis ? 'disabled' : ''} data-page="${page}">${label}</button>`;
  let html = '';
  if (tp > 1) {
    html = b('‹', state.page - 1, state.page === 1);
    for (let i = Math.max(1, state.page - 2); i <= Math.min(tp, state.page + 2); i++) html += b(i, i, false, i === state.page);
    html += b('›', state.page + 1, state.page === tp);
  }
  $('pg').innerHTML = html;
  $('pg').querySelectorAll('button[data-page]').forEach((btn) =>
    btn.addEventListener('click', () => { state.page = Number(btn.dataset.page); load(); }));
}

window.setActive = async (id, isActive) => {
  const u = rows.find((r) => r.id === id);
  if (!confirm(`${isActive ? 'Mở khóa' : 'Khóa'} tài khoản ${u ? u.username : ''}?`)) return;
  try {
    const r = await api(`${API}/${id}/active`, { method: 'PATCH', body: JSON.stringify({ isActive }) });
    toast(r.message);
    load();
  } catch (e) { toast(e.message, false); }
};

window.resetPwd = async (id) => {
  const u = rows.find((r) => r.id === id);
  if (!confirm(`Đặt lại mật khẩu của ${u ? u.username : 'tài khoản này'} về mặc định?`)) return;
  try {
    const r = await api(`${API}/${id}/reset-password`, { method: 'POST' });
    $('pwdUser').textContent = r.username;
    $('pwdValue').textContent = r.newPassword;
    $('mPwd').classList.add('show');
  } catch (e) { toast(e.message, false); }
};

$('btnProvision').addEventListener('click', async () => {
  if (!confirm('Tạo tài khoản cho tất cả sinh viên và giảng viên chưa có tài khoản?')) return;
  $('btnProvision').disabled = true;
  try {
    const r = await api(`${API}/provision`, { method: 'POST' });
    toast(`Đã tạo ${r.students} tài khoản sinh viên, ${r.advisors} tài khoản giảng viên`);
    state.page = 1;
    load();
  } catch (e) { toast(e.message, false); }
  finally { $('btnProvision').disabled = false; }
});

document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => b.closest('.overlay').classList.remove('show')));

let timer;
$('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.page = 1; load(); }, 350); });
['fRole', 'fStatus', 'fStudentStatus'].forEach((id) => $(id).addEventListener('change', () => { state.page = 1; load(); }));

load();