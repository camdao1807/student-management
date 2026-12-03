const API = '/student-classes';
let classes = [];
let advisorsMap = new Map(); // id lớp -> { name, code }
let selectedId = null;
let editingId = null;
let available = [];

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Giảng viên (role 'advisor') chỉ xem: lớp mình làm CVHT + bảng điểm tổng hợp, không tạo / sửa / xóa / chuyển lớp
const ME = (typeof Auth !== 'undefined' && Auth.user()) || null;
const IS_LECTURER = !!ME && ME.role === 'advisor';
const advisorOf = (classId) => (IS_LECTURER
  ? { name: ME.fullName || ME.full_name || ME.username || '', code: ME.refCode || '' }
  : advisorsMap.get(String(classId)));

async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(msg || 'Có lỗi xảy ra');
  }
  return data;
}

// ===== CVHT đang phụ trách (cùng API với trang Quản lý khoa) =====
const sameId = (a, b) => String(a) === String(b);

// Panel chi tiết (phân lớp / điểm) được gắn ngay dưới dòng lớp đang chọn
const detailSection = document.querySelector('section.detail');
const detailHome = detailSection.parentNode;
const detailAnchor = detailSection.nextSibling;

function placeDetail() {
  const row = selectedId !== null && selectedId !== undefined
    ? $('classBody').querySelector(`tr[data-id="${CSS.escape(String(selectedId))}"]`)
    : null;
  if (!row) { detailHome.insertBefore(detailSection, detailAnchor); return; } // chưa chọn lớp: về chỗ cũ
  const tr = document.createElement('tr');
  tr.className = 'detail-row';
  const td = document.createElement('td');
  td.colSpan = 9;
  tr.appendChild(td);
  row.after(tr);
  td.appendChild(detailSection);
}
const findClass = (id) => classes.find((c) => sameId(c.id, id));
let advisorError = '';

async function fetchActiveAdvisors(limit, withStatus) {
  const map = new Map();
  let got = 0;
  for (let page = 1; page <= 100; page++) {
    const q = `${withStatus ? 'status=active&' : ''}limit=${limit}&page=${page}`;
    const res = await api(`/advisor-assignments?${q}`);
    const items = Array.isArray(res) ? res : (res.items || res.data || []);
    const total = Array.isArray(res) ? items.length : (res.total ?? items.length);
    items.forEach((r) => {
      if (r.status && r.status !== 'active') return; // chỉ lấy CVHT đang phụ trách
      const cid = r.studentClassId ?? r.classId ?? r.class_id;
      if (cid === undefined || cid === null) return;
      map.set(String(cid), {
        name: r.employeeName ?? r.advisorName ?? r.fullName ?? r.full_name ?? '',
        code: r.employeeCode ?? r.advisorCode ?? '',
      });
    });
    got += items.length;
    if (!items.length || got >= total) break;
  }
  return map;
}

async function loadAdvisors() {
  advisorError = '';
  let lastErr;
  for (const [limit, withStatus] of [[50, true], [10, true], [50, false], [10, false]]) {
    try { return await fetchActiveAdvisors(limit, withStatus); }
    catch (err) { lastErr = err; }
  }
  advisorError = (lastErr && lastErr.message) || 'Không tải được danh sách CVHT';
  console.error('[student-classes] Không tải được CVHT:', lastErr);
  return new Map();
}

// ===== Danh sách lớp =====
async function loadClasses() {
  classes = await api(IS_LECTURER ? `${API}?scope=advisor` : API);
  renderStats();
  renderYearOptions();
  renderClasses();
}

function renderStats() {
  const active = classes.filter((c) => c.isActive).length;
  $('statTotal').textContent = classes.length;
  $('statActive').textContent = active;
  $('statActiveRate').textContent = classes.length ? `${((active / classes.length) * 100).toFixed(1)}%` : '0%';
  $('statStudents').textContent = classes.reduce((sum, c) => sum + c.studentCount, 0);
  $('statEmpty').textContent = classes.filter((c) => c.studentCount === 0).length;
}

function renderYearOptions() {
  const current = $('yearFilter').value;
  const years = [...new Set(classes.map((c) => c.academicYear))].sort();
  $('yearFilter').innerHTML =
    '<option value="all">Tất cả niên khóa</option>' +
    years.map((y) => `<option value="${esc(y)}">${esc(y)}</option>`).join('');
  $('yearFilter').value = years.includes(current) ? current : 'all';
}

function renderClasses() {
  const kw = $('classSearch').value.trim().toLowerCase();
  const advKw = $('advisorSearch').value.trim().toLowerCase();
  const status = $('statusFilter').value;
  const year = $('yearFilter').value;

  const shown = classes.filter((c) => {
    const text = `${c.classCode} ${c.className} ${Catalog.canonical(c.majorName)}`.toLowerCase();
    const adv = advisorOf(c.id);
    const advText = adv ? `${adv.name} ${adv.code}`.toLowerCase() : '';
    const okKw = !kw || text.includes(kw);
    const okAdv = !advKw || advText.includes(advKw);
    const okStatus = status === 'all' || (status === 'active' ? c.isActive : !c.isActive);
    const okYear = year === 'all' || c.academicYear === year;
    return okKw && okAdv && okStatus && okYear;
  });

  $('classBody').innerHTML = shown.length
    ? shown.map((c, i) => {
      const adv = advisorOf(c.id);
      return `
      <tr data-id="${c.id}" class="${sameId(c.id, selectedId) ? 'selected' : ''}">
        <td>${String(i + 1).padStart(2, '0')}</td>
        <td><span class="code">${esc(c.classCode)}</span></td>
        <td><a href="#" class="class-link" data-detail="${c.id}" title="Xem chi tiết lớp">${esc(c.className)}</a></td>
        <td>${esc(Catalog.canonical(c.majorName))}</td>
        <td>${adv ? esc(adv.name || adv.code || '—') : (advisorError ? `<span class="muted" title="${esc(advisorError)}">Lỗi tải CVHT</span>` : '<span class="muted">Chưa có</span>')}</td>
        <td>${esc(c.academicYear)}</td>
        <td><strong>${c.studentCount}</strong></td>
        <td><span class="status-pill ${c.isActive ? 'status-studying' : 'status-no_status'}">${c.isActive ? 'Hoạt động' : 'Đã tắt'}</span></td>
        <td>
          <div class="cell-actions">
            ${IS_LECTURER
    ? `<button type="button" class="sm" data-act="grades" data-id="${c.id}">Xem điểm</button>`
    : `<button type="button" class="sm" data-act="edit" data-id="${c.id}">Sửa</button>
            <button type="button" class="sm danger" data-act="delete" data-id="${c.id}">Xóa</button>`}
          </div>
        </td>
      </tr>`;
    }).join('')
    : `<tr><td colspan="9" class="empty-report">${IS_LECTURER
      ? 'Bạn chưa được phân công làm cố vấn học tập lớp nào.'
      : 'Không có lớp nào phù hợp. Chọn "Thêm lớp" để tạo lớp mới.'}</td></tr>`;

  placeDetail();
  $('tableFoot').textContent = `Hiển thị ${shown.length} trong tổng số ${classes.length} lớp`;
}

['classSearch', 'advisorSearch', 'statusFilter', 'yearFilter'].forEach((id) =>
  $(id).addEventListener(['classSearch', 'advisorSearch'].includes(id) ? 'input' : 'change', renderClasses),
);

$('classBody').addEventListener('click', async (e) => {
  if (e.target.closest('.detail-row')) return; // click trong panel chi tiết thì bỏ qua
  const link = e.target.closest('[data-detail]'); // bấm tên lớp: mở chi tiết lớp, không đóng / mở panel phân lớp
  if (link) { e.preventDefault(); await openClassDetail(link.dataset.detail); return; }
  try {
    const btn = e.target.closest('button[data-act]');
    const row = e.target.closest('tr[data-id]');
    if (btn) {
      const id = btn.dataset.id;
      if (btn.dataset.act === 'grades') {
        if (sameId(selectedId, id)) closeDetail(); else await selectClass(id);
      }
      if (!IS_LECTURER && btn.dataset.act === 'edit') openDialog(findClass(id));
      if (!IS_LECTURER && btn.dataset.act === 'delete') await deleteClass(id);
    } else if (row) {
      // Bấm lại đúng lớp đang mở thì ẩn panel đi
      if (sameId(selectedId, row.dataset.id)) closeDetail(); else await selectClass(row.dataset.id);
    }
  } catch (err) {
    console.error(err);
    alert(err.message || 'Có lỗi xảy ra');
  }
});

function closeDetail() {
  selectedId = null;
  $('studentPanel').hidden = true;
  $('gradePanel').hidden = true;
  $('detailEmpty').hidden = false;
  renderClasses(); // bỏ highlight dòng và đưa panel về chỗ cũ
}

async function deleteClass(id) {
  const c = findClass(id);
  if (!c) return;
  if (!confirm(`Xóa lớp ${c.classCode}?`)) return;
  try {
    await api(`${API}/${id}`, 'DELETE');
    if (sameId(selectedId, id)) {
      selectedId = null;
      $('studentPanel').hidden = true;
      $('detailEmpty').hidden = false;
    }
    await loadClasses();
  } catch (err) { alert(err.message); }
}

// ===== Thêm / sửa lớp =====
const dialog = $('classDialog');
const form = $('classForm');

// Ô Ngành học lấy từ danh sách khoa/ngành dùng chung
function populateMajors() {
  form.majorName.innerHTML =
    '<option value="">-- Chọn ngành --</option>' +
    Catalog.FACULTIES.map((f) =>
      `<optgroup label="${esc(f.name)}">${f.majors.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}</optgroup>`,
    ).join('');
}
populateMajors();

function openDialog(cls) {
  editingId = cls ? cls.id : null;
  $('dialogTitle').textContent = cls ? 'Sửa lớp' : 'Thêm lớp';
  form.reset();
  $('formError').textContent = '';
  if (cls) {
    form.classCode.value = cls.classCode;
    form.clsName.value = cls.className;
    const major = Catalog.canonical(cls.majorName);
    if (![...form.majorName.options].some((o) => o.value === major)) {
      form.majorName.add(new Option(major, major)); // ngành lạ chưa có trong danh sách chung
    }
    form.majorName.value = major;
    form.academicYear.value = cls.academicYear;
    form.isActive.checked = cls.isActive;
  }
  dialog.showModal();
}

$('btnAdd').addEventListener('click', () => openDialog(null));
$('btnCancel').addEventListener('click', () => dialog.close());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    classCode: form.classCode.value.trim(),
    className: form.clsName.value.trim(),
    majorName: form.majorName.value.trim(),
    academicYear: form.academicYear.value.trim(),
    isActive: form.isActive.checked,
  };
  try {
    await api(editingId ? `${API}/${editingId}` : API, editingId ? 'PUT' : 'POST', payload);
    dialog.close();
    await loadClasses();
  } catch (err) { $('formError').textContent = err.message; }
});

// ===== Bảng điểm tổng hợp (chỉ đọc, dành cho CVHT) =====
const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toFixed(2));

async function loadGradeSummary() {
  $('gradeBody').innerHTML = '<tr><td colspan="8" class="empty-report">Đang tải...</td></tr>';
  $('gradeStats').textContent = '';
  try {
    renderGradeSummary(await api(`${API}/${selectedId}/grades`));
  } catch (err) {
    $('gradeBody').innerHTML = `<tr><td colspan="8" class="empty-report">${esc(err.message)}</td></tr>`;
  }
}

function subjectTable(s) {
  if (!s.subjects.length) return '<span class="muted">Chưa có điểm học phần nào.</span>';
  return `<table class="gr-sub"><thead><tr><th>Học kỳ</th><th>Học phần</th><th>Tín chỉ</th><th>Điểm (10)</th><th>Điểm chữ</th></tr></thead><tbody>${
    s.subjects.map((x) => `<tr><td>${esc(x.term)}</td><td>${esc(x.subjectCode)} - ${esc(x.subjectName)}</td><td>${x.credits}</td><td>${x.total10 === null ? '—' : Number(x.total10).toFixed(1)}</td><td>${x.letter ? esc(x.letter) : '—'}</td></tr>`).join('')
  }</tbody></table>`;
}

function renderGradeSummary(d) {
  const sm = d.summary;
  $('gradeStats').textContent = `${sm.total} sinh viên • GPA trung bình lớp: ${fmt(sm.avgGpa4)} • ${sm.warned} sinh viên cần lưu ý`;
  $('gradeBody').innerHTML = d.students.length
    ? d.students.map((s, i) => `
      <tr class="gr-row" data-sid="${s.studentId}">
        <td>${String(i + 1).padStart(2, '0')}</td>
        <td><span class="code">${esc(s.studentCode)}</span></td>
        <td>${esc(s.fullName)}</td>
        <td><strong>${fmt(s.gpa4)}</strong></td>
        <td>${fmt(s.avg10)}</td>
        <td>${s.creditsEarned} / ${s.creditsGraded}</td>
        <td>${s.failedCount}</td>
        <td>${s.warnings.length ? s.warnings.map((w) => `<span class="tag-warn">${esc(w)}</span>`).join('') : '<span class="tag-ok">Bình thường</span>'}</td>
      </tr>
      <tr class="gr-detail" data-for="${s.studentId}" hidden><td colspan="8">${subjectTable(s)}</td></tr>`).join('')
    : '<tr><td colspan="8" class="empty-report">Lớp chưa có sinh viên.</td></tr>';
}

$('gradeBody').addEventListener('click', (e) => {
  const row = e.target.closest('tr.gr-row');
  if (!row) return;
  const detail = $('gradeBody').querySelector(`tr.gr-detail[data-for="${row.dataset.sid}"]`);
  if (detail) detail.hidden = !detail.hidden;
});

function setupLecturerView() {
  ['btnSeed', 'btnAdd'].forEach((id) => { if ($(id)) $(id).style.display = 'none'; });
  const warn = document.querySelector('.metric-warn');
  if (warn) warn.style.display = 'none';
  $('pageDesc').textContent = 'Các lớp bạn làm cố vấn học tập. Bạn chỉ được xem điểm tổng hợp, không thể sửa hoặc xóa.';
  $('detailEmpty').textContent = 'Bấm vào một lớp để xem điểm tổng hợp các học phần của sinh viên trong lớp.';
}

// ===== Phân lớp =====
// Panel mở ngay dưới dòng lớp vừa bấm (xem placeDetail). Chỉ cuộn tối thiểu nếu panel nằm ngoài màn hình.
async function selectClass(id) {
  const changed = !sameId(selectedId, id);
  selectedId = id;
  const c = findClass(id);
  if (!c) throw new Error('Không tìm thấy lớp (danh sách có thể đã thay đổi, hãy tải lại trang).');
  $('detailEmpty').hidden = true;
  if (IS_LECTURER) {
    $('studentPanel').hidden = true;
    $('gradePanel').hidden = false;
    $('gradeTitle').textContent = `Điểm tổng hợp: ${c.classCode} - ${c.className}`;
    await Promise.all([loadClasses(), loadGradeSummary()]);
    if (changed) detailSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  $('studentPanel').hidden = false;
  $('panelTitle').textContent = `Phân lớp: ${c.classCode} - ${c.className}`;
  $('searchBox').value = '';
  await Promise.all([loadClasses(), loadStudents(), loadAvailable(), loadHistory()]);
  if (changed) detailSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function loadStudents() {
  const list = await api(`${API}/${selectedId}/students`);
  $('studentList').innerHTML = list.length
    ? list.map((s) => `<li style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span><span class="code">${esc(s.studentCode)}</span> ${esc(s.fullName)}</span>
        <button type="button" class="sm danger" data-remove="${s.id}" data-name="${esc(s.fullName)}">Xóa khỏi lớp</button>
      </li>`).join('')
    : '<li class="list-empty">Lớp chưa có sinh viên.</li>';
}

// Xóa 1 sinh viên khỏi lớp đang chọn (không xóa sinh viên khỏi hệ thống)
$('studentList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-remove]');
  if (!btn || IS_LECTURER) return;
  const c = findClass(selectedId);
  if (!confirm(`Xóa sinh viên "${btn.dataset.name}" khỏi lớp ${c ? c.classCode : ''}?`)) return;
  btn.disabled = true;
  try {
    await api(`${API}/${selectedId}/students/${btn.dataset.remove}`, 'DELETE');
    await selectClass(selectedId);
  } catch (err) {
    btn.disabled = false;
    alert(err.message);
  }
});

async function loadAvailable() {
  available = await api(`${API}/${selectedId}/available-students`);
  renderAvailable();
}

function renderAvailable() {
  const kw = $('searchBox').value.trim().toLowerCase();
  const checked = new Set([...document.querySelectorAll('#availableList input:checked')].map((i) => i.value));
  const shown = available.filter(
    (s) => s.studentCode.toLowerCase().includes(kw) || s.fullName.toLowerCase().includes(kw),
  );
  $('availableList').innerHTML = shown.length
    ? shown.map((s) => `
      <li><label>
        <input type="checkbox" value="${s.id}" ${checked.has(s.id) ? 'checked' : ''} />
        <span class="code">${esc(s.studentCode)}</span> ${esc(s.fullName)}
        <span class="sub-class">${s.currentClassCode ? `đang ở ${esc(s.currentClassCode)}` : 'chưa có lớp'}</span>
      </label></li>`).join('')
    : '<li class="list-empty">Không có sinh viên nào để chuyển.</li>';
}

$('searchBox').addEventListener('input', renderAvailable);

// ===== Lịch sử chuyển lớp (để admin biết sinh viên đổi lớp khi nào) =====
const fmtTime = (v) => {
  const d = new Date(v);
  return isNaN(d) ? '' : d.toLocaleString('vi-VN', { hour12: false });
};
const clsLabel = (code) => (code ? `<span class="code">${esc(code)}</span>` : '<span class="muted">Chưa có lớp</span>');

async function loadHistory() {
  const body = $('historyBody');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="5" class="muted">Đang tải...</td></tr>';
  try {
    const list = await api(`${API}/${selectedId}/history`);
    body.innerHTML = list.length
      ? list.map((h) => `
        <tr>
          <td>${esc(fmtTime(h.createdAt))}</td>
          <td><span class="code">${esc(h.studentCode)}</span> ${esc(h.studentName)}</td>
          <td>${clsLabel(h.fromClassCode)}</td>
          <td>${clsLabel(h.toClassCode)}</td>
          <td>${sameId(h.toClassId, selectedId) ? '<span class="tag-ok">Vào lớp</span>' : '<span class="tag-warn">Rời lớp</span>'}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="muted">Chưa có lịch sử chuyển lớp.</td></tr>';
  } catch (err) {
    body.innerHTML = `<tr><td colspan="5" class="muted">${esc(err.message)}</td></tr>`;
  }
}

$('btnAssign').addEventListener('click', async () => {
  const studentIds = [...document.querySelectorAll('#availableList input:checked')].map((i) => i.value);
  if (!studentIds.length) { alert('Hãy tick chọn ít nhất 1 sinh viên'); return; }
  try {
    const r = await api(`${API}/${selectedId}/students`, 'POST', { studentIds });
    alert(`Đã chuyển ${r.moved} sinh viên vào lớp`);
    await selectClass(selectedId);
  } catch (err) { alert(err.message); }
});

// ===== Thêm lớp mẫu: mỗi ngành 2 lớp (bỏ qua lớp đã có) =====
const MAJOR_PREFIX = {
  'Công nghệ thông tin': 'CNTT', 'Kỹ thuật máy tính': 'KTMT', 'Trí tuệ nhân tạo': 'TTNT',
  'Công nghệ kỹ thuật điện – điện tử': 'DDT', 'Điều khiển và tự động hóa': 'DKTD', 'Kỹ thuật cơ điện tử': 'CDT',
  'Y khoa': 'YK', 'Điều dưỡng': 'DD', 'Hộ sinh': 'HS', 'Dinh dưỡng': 'DDG', 'Kỹ thuật phục hồi chức năng': 'PHCN',
  'Giáo dục mầm non': 'GDMN', 'Giáo dục tiểu học': 'GDTH', 'Giáo dục học': 'GDH',
  'Luật': 'LUAT', 'Luật kinh tế': 'LKT',
  'Quản trị khách sạn': 'QTKS', 'Quản trị dịch vụ du lịch và lữ hành': 'QTLH', 'Quản trị nhà hàng và dịch vụ ăn uống': 'QTNH',
  'Ngôn ngữ Anh': 'NNA', 'Ngôn ngữ Nhật': 'NNN', 'Ngôn ngữ Trung Quốc': 'NNT', 'Ngôn ngữ Hàn Quốc': 'NNH',
  'Kế toán': 'KT', 'Tài chính – Ngân hàng': 'TCNH', 'Quản trị kinh doanh': 'QTKD',
  'Marketing': 'MKT', 'Truyền thông đa phương tiện': 'TTDPT', 'Công nghệ thực phẩm': 'CNTP',
};
const SEED_YEARS = ['2024-2028', '2025-2029'];

$('btnSeed').addEventListener('click', async () => {
  if (!confirm('Tự tạo 2 lớp cho mỗi ngành (lớp nào đã có mã trùng sẽ được bỏ qua). Tiếp tục?')) return;
  const btn = $('btnSeed');
  btn.disabled = true;
  const exists = new Set(classes.map((c) => c.classCode.toUpperCase()));
  let ok = 0, skip = 0;
  const fail = [];
  try {
    for (const f of Catalog.FACULTIES) {
      for (const major of f.majors) {
        const prefix = MAJOR_PREFIX[major];
        if (!prefix) continue;
        for (let i = 0; i < 2; i++) {
          const n = String(i + 1).padStart(2, '0');
          const code = prefix + n;
          if (exists.has(code)) { skip++; continue; }
          btn.textContent = `Đang thêm ${code}...`;
          try {
            await api(API, 'POST', {
              classCode: code, className: `${major} ${n}`, majorName: major,
              academicYear: SEED_YEARS[i], isActive: true,
            });
            ok++;
          } catch (err) { fail.push(`${code}: ${err.message}`); }
        }
      }
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Thêm lớp mẫu';
    await loadClasses();
  }
  alert(`Đã thêm ${ok} lớp, bỏ qua ${skip} lớp đã có, lỗi ${fail.length}.${fail.length ? '\n' + fail.join('\n') : ''}`);
});

// ===== In danh sách lớp (mẫu giấy A4) =====
const SCHOOL_NAME = 'SM UNIVERSITY';        // đổi thành tên trường của bạn
const SCHOOL_DEPT = 'PHÒNG ĐÀO TẠO';

const fmtDay = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (v ? String(v) : '');
};
const fmtGender = (g) => {
  const s = String(g ?? '').trim().toLowerCase();
  if (['male', 'm', 'nam', '1'].includes(s)) return 'Nam';
  if (['female', 'f', 'nu', 'nữ', '0'].includes(s)) return 'Nữ';
  return g ? String(g) : '';
};

async function printRoster(classId = selectedId) {
  if (!classId) { alert('Hãy chọn một lớp trước'); return; }
  let d;
  try { d = await api(`${API}/${classId}/roster`); }
  catch (err) { alert(err.message); return; }

  const c = d.class;
  const adv = advisorOf(c.id);
  const hit = Catalog.find(c.majorName);
  const faculty = hit ? hit.faculty.name : '';
  const given = (n) => String(n || '').trim().split(/\s+/).pop();
  const list = [...d.students].sort((a, b) =>
    given(a.fullName).localeCompare(given(b.fullName), 'vi') || String(a.fullName).localeCompare(String(b.fullName), 'vi'));
  const male = list.filter((s) => fmtGender(s.gender) === 'Nam').length;
  const female = list.filter((s) => fmtGender(s.gender) === 'Nữ').length;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');

  const rows = list.map((s, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td class="c">${esc(s.studentCode)}</td>
      <td>${esc(s.fullName)}</td>
      <td class="c">${esc(fmtDay(s.dob))}</td>
      <td class="c">${esc(fmtGender(s.gender))}</td>
      <td class="c">${esc(s.phone || '')}</td>
      <td>${esc(s.email || '')}</td>
      <td></td>
    </tr>`).join('');

  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Danh sách lớp ${esc(c.classCode)}</title>
<style>
  @page{size:A4 portrait;margin:15mm 12mm}
  *{box-sizing:border-box}
  body{font-family:"Times New Roman",Times,serif;font-size:13px;color:#000;margin:0;padding-right:1px}
  .top{display:flex;justify-content:space-between;text-align:center;line-height:1.35}
  .top .l{width:45%}.top .r{width:55%}
  .top b{text-transform:uppercase}
  h1{text-align:center;font-size:19px;margin:18px 0 4px;text-transform:uppercase}
  .sub{text-align:center;margin:0 0 12px;font-style:italic}
  .info{display:grid;grid-template-columns:1fr 1fr;gap:3px 20px;margin-bottom:10px}
  table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border-top:1px solid #000;border-left:1px solid #000}
  thead{display:table-header-group}
  tr{page-break-inside:avoid}
  th,td{border-right:1px solid #000;border-bottom:1px solid #000;padding:5px 4px;font-size:12px;vertical-align:middle;overflow-wrap:anywhere}
  th:first-child{white-space:nowrap}
  th{text-align:center;font-weight:700;background:#f1f1f1}
  td.c{text-align:center}
  .sum{margin:10px 0}
  .sign{display:flex;justify-content:space-between;margin-top:22px;text-align:center;page-break-inside:avoid}
  .sign div{width:32%}
  .sign .sp{height:70px}
  .date{text-align:right;font-style:italic;margin-top:14px}
</style></head><body>
  <div class="top">
    <div class="l">${esc(SCHOOL_NAME)}<br><b>${esc(SCHOOL_DEPT)}</b><br>-------</div>
    <div class="r"><b>Cộng hòa xã hội chủ nghĩa Việt Nam</b><br><b>Độc lập - Tự do - Hạnh phúc</b><br>-------</div>
  </div>
  <h1>Danh sách sinh viên lớp ${esc(c.classCode)}</h1>
  <p class="sub">Niên khóa ${esc(c.academicYear)}</p>
  <div class="info">
    <div>Mã lớp: <b>${esc(c.classCode)}</b></div>
    <div>Tên lớp: <b>${esc(c.className)}</b></div>
    <div>Ngành: <b>${esc(Catalog.canonical(c.majorName))}</b></div>
    <div>Khoa: <b>${esc(faculty || '...')}</b></div>
    <div>Cố vấn học tập: <b>${esc(adv && (adv.name || adv.code) ? adv.name || adv.code : '...')}</b></div>
    <div>Sĩ số: <b>${list.length}</b> (Nam: ${male} - Nữ: ${female})</div>
  </div>
  <table>
    <colgroup><col style="width:6%"><col style="width:12%"><col style="width:18%"><col style="width:11%"><col style="width:9%"><col style="width:12%"><col style="width:21%"><col style="width:11%"></colgroup>
    <thead><tr><th>STT</th><th>MSSV</th><th>Họ và tên</th><th>Ngày sinh</th><th>Giới tính</th><th>Điện thoại</th><th>Email</th><th>Ghi chú</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8" class="c">Lớp chưa có sinh viên</td></tr>'}</tbody>
  </table>
  <p class="sum">Tổng số: <b>${list.length}</b> sinh viên.</p>
  <div class="date">Ngày ${dd} tháng ${mm} năm ${now.getFullYear()}</div>
  <div class="sign">
    <div><b>Người lập danh sách</b><div class="sp"></div>(Ký, ghi rõ họ tên)</div>
    <div><b>Cố vấn học tập</b><div class="sp"></div>${esc(adv && adv.name ? adv.name : '(Ký, ghi rõ họ tên)')}</div>
    <div><b>Trưởng khoa / Phòng Đào tạo</b><div class="sp"></div>(Ký, đóng dấu)</div>
  </div>
</body></html>`;

  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  frame.onload = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    finally { setTimeout(() => frame.remove(), 2000); }
  };
  frame.srcdoc = html;
}

['btnPrint', 'btnPrintG'].forEach((id) => { if ($(id)) $(id).addEventListener('click', () => printRoster()); });

// ===== Chi tiết lớp (bấm vào tên lớp): thông tin lớp + danh sách sinh viên đầy đủ =====
const detailDialog = $('detailDialog');
let detailClassId = null;

async function openClassDetail(id) {
  const c = findClass(id);
  if (!c) return;
  detailClassId = id;
  $('cdTitle').textContent = `Chi tiết lớp ${c.classCode} - ${c.className}`;
  $('cdInfo').innerHTML = '';
  $('cdBody').innerHTML = '<tr><td colspan="8" class="muted">Đang tải...</td></tr>';
  detailDialog.showModal();
  try {
    const d = await api(`${API}/${id}/roster`);
    const adv = advisorOf(id);
    const hit = Catalog.find(d.class.majorName);
    const given = (n) => String(n || '').trim().split(/\s+/).pop();
    const list = [...d.students].sort((a, b) =>
      given(a.fullName).localeCompare(given(b.fullName), 'vi') || String(a.fullName).localeCompare(String(b.fullName), 'vi'));
    const male = list.filter((s) => fmtGender(s.gender) === 'Nam').length;
    const female = list.filter((s) => fmtGender(s.gender) === 'Nữ').length;
    const item = (label, value) => `<div><span>${label}</span><b>${esc(value || '—')}</b></div>`;
    $('cdInfo').innerHTML = [
      item('Mã lớp', d.class.classCode),
      item('Tên lớp', d.class.className),
      item('Ngành', Catalog.canonical(d.class.majorName)),
      item('Khoa', hit ? hit.faculty.name : ''),
      item('Niên khóa', d.class.academicYear),
      item('Cố vấn học tập', adv && (adv.name || adv.code)),
      item('Trạng thái', c.isActive ? 'Đang hoạt động' : 'Đã tắt'),
      item('Sĩ số', `${list.length} (Nam: ${male} - Nữ: ${female})`),
    ].join('');
    $('cdBody').innerHTML = list.length
      ? list.map((s, i) => `
        <tr>
          <td>${i + 1}</td>
          <td><span class="code">${esc(s.studentCode)}</span></td>
          <td>${esc(s.fullName)}</td>
          <td>${esc(fmtDay(s.dob))}</td>
          <td>${esc(fmtGender(s.gender))}</td>
          <td>${esc(s.phone || '')}</td>
          <td>${esc(s.email || '')}</td>
          <td>${esc(s.hometown || '')}</td>
        </tr>`).join('')
      : '<tr><td colspan="8" class="muted">Lớp chưa có sinh viên.</td></tr>';
  } catch (err) {
    $('cdBody').innerHTML = `<tr><td colspan="8" class="muted">${esc(err.message)}</td></tr>`;
  }
}

$('btnCdClose').addEventListener('click', () => detailDialog.close());
$('btnCdPrint').addEventListener('click', () => printRoster(detailClassId));
detailDialog.addEventListener('click', (e) => { if (e.target === detailDialog) detailDialog.close(); }); // bấm ra ngoài thì đóng

(async function init() {
  if (IS_LECTURER) setupLecturerView();
  try {
    advisorsMap = IS_LECTURER ? new Map() : await loadAdvisors();
    await loadClasses();
  } catch (err) {
    console.error(err);
    $('classBody').innerHTML = `<tr><td colspan="9" class="empty-report">Không tải được danh sách lớp: ${esc(err.message)}</td></tr>`;
  }
})();