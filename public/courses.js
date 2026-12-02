/* ===== Giao diện panel chi tiết (nhúng sẵn, không cần sửa academic.css) ===== */
(() => {
  const st = document.createElement('style');
  st.textContent = `
  #detail{min-width:0;max-width:100%;overflow-x:hidden}
  #detail *{box-sizing:border-box;min-width:0}
  #detail h4{margin:20px 0 8px}
  #detail select,#detail input{display:block;width:100%;height:38px;padding:0 10px;font:inherit;font-size:13px;color:inherit;border:1px solid #d6dbe6;border-radius:8px;background:#fff}
  #detail button{height:38px;padding:0 14px;white-space:nowrap}
  #detail button.sm{height:28px;padding:0 10px}
  #detail .assign,#detail .pre-add{display:flex;flex-direction:column;gap:8px;margin-top:8px;grid-template-columns:none}
  #detail .pre-add-row{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%}
  #detail .pre-add-row.st-row{grid-template-columns:1fr auto}
  #detail .pre{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;margin:6px 0;border:1px solid #e5e9f2;border-radius:10px;background:#fafbfd}
  #detail .pre .grow{flex:1 1 140px;font-size:13px;line-height:1.4;word-break:break-word}
  #detail .pre small{display:block;color:#64748b;font-size:12px}
  #detail .hint-txt{font-size:12px;color:#64748b;line-height:1.6;margin-bottom:8px;padding:8px 10px;background:#f8fafc;border-radius:8px}
  #detail .chain{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;margin-bottom:8px;background:#f8fafc;border-radius:10px}
  #detail .chain .chip{padding:3px 9px;border-radius:999px;font-size:12px;font-weight:600;background:#e0e7ff;color:#3730a3}
  #detail .chain .chip.t-prior{background:#fef3c7;color:#92400e}
  #detail .chain .chip.me{background:#2563eb;color:#fff}
  #detail .chain .arrow{color:#94a3b8}
  #detail .st-list{max-height:240px;overflow:auto;margin-top:8px}
  #detail .mut{word-break:break-word}`;
  document.head.appendChild(st);
})();

const API = '/courses';
const CAT = { general: 'Đại cương', foundation: 'Cơ sở ngành', major: 'Chuyên ngành', elective: 'Tự chọn' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { page: 1, limit: 10, search: '', department: '', category: '', status: '', credits: '' };
let current = null, courseList = [], editing = null, timer, teach = {};
let teachOpts = { terms: [], employees: [] };

function toast(msg, ok = true) {
  const t = $('toast'); t.textContent = msg; t.style.background = ok ? '#16a34a' : '#dc2626'; t.style.display = 'block';
  clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = 'none'), 3500);
}
async function api(url, opt = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opt });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join('; ') : data.message || 'Có lỗi xảy ra');
  return data;
}
const creditText = (c) => `${c.credits} (${c.theoryCredits}+${c.practiceCredits})`;
const loadTeach = async () => { teach = Object.fromEntries((await api('/course-teachings')).map((t) => [t.courseId, t])); };
const termCell = (id) => (teach[id]?.termLabel ? `<span class="tag s-graduated">${esc(teach[id].termLabel)}</span>` : '<span class="mut">—</span>');
const lecCell = (id) => (teach[id]?.lecturerName ? `${esc(teach[id].lecturerName)}<small>${esc(teach[id].lecturerCode)}</small>` : '<span class="mut">—</span>');
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

async function init() {
  const o = await api(`${API}/options`);
  courseList = o.courses;
  const to = await api('/course-teachings/options');
  teachOpts = to;
  $('fTerm').innerHTML += to.terms.map((t) => `<option value="${t.id}">${esc(t.label)}</option>`).join('');
  $('fLecturer').innerHTML += to.employees.map((e) => `<option value="${e.id}">${esc(e.code)} - ${esc(e.name)}</option>`).join('');
  await loadTeach();
  $('fDept').innerHTML += o.departments.map((d) => `<option>${esc(d)}</option>`).join('');
  $('deptList').innerHTML = o.departments.map((d) => `<option value="${esc(d)}">`).join('');
  loadStats(); load();
}

async function loadStats() {
  const s = await api(`${API}/stats`);
  $('sTotal').textContent = s.total;
  $('sActive').innerHTML = `${s.active} <small>môn</small>`;
  $('sActiveSub').textContent = `${pct(s.active, s.total)}% tổng số môn`;
  $('sPre').innerHTML = `${s.withPrereq} <small>môn</small>`;
  $('sPreSub').textContent = `${pct(s.withPrereq, s.total)}% có ràng buộc`;
  $('sApp').innerHTML = `${pct(s.approved, s.total)}%`;
  $('sAppSub').textContent = `${s.approved}/${s.total} đề cương`;
}

async function load() {
  const p = new URLSearchParams();
  Object.entries(state).forEach(([k, v]) => v !== '' && p.set(k, v));
  const { items, total } = await api(`${API}?${p}`);
  const off = (state.page - 1) * state.limit;
  $('rows').innerHTML = items.length ? items.map((c, i) => `
    <tr class="pick ${current === c.id ? 'sel' : ''}" data-id="${c.id}">
      <td>${String(off + i + 1).padStart(2, '0')}</td><td><b>${esc(c.code)}</b></td>
      <td>${esc(c.name)}<small>${esc(c.description)}</small></td><td>${creditText(c)}</td>
      <td>${esc(c.department)}</td><td>${termCell(c.id)}</td><td>${lecCell(c.id)}</td><td>${c.prerequisiteCount || '—'}</td>
      <td><span class="tag ${c.status === 'active' ? 's-active' : 's-ended'}">${c.status === 'active' ? 'Đang giảng dạy' : 'Ngưng'}</span></td></tr>`).join('')
    : '<tr><td colspan="9" class="empty">Không có môn học nào khớp bộ lọc.</td></tr>';
  const pages = Math.max(1, Math.ceil(total / state.limit));
  $('info').textContent = `Hiển thị ${items.length} / ${total} môn học`;
  $('pages').innerHTML = Array.from({ length: pages }, (_, i) => `<button class="sm ${i + 1 === state.page ? 'on' : ''}" data-p="${i + 1}">${i + 1}</button>`).join('');
}

async function showDetail(id) {
  current = id;
  const c = await api(`${API}/${id}`);
  editing = c;
  const used = new Set([c.id, ...c.prerequisites.map((p) => p.courseId)]);
  const w = [['Chuyên cần & Ý thức học tập', c.wAttendance, ''], ['Bài tập / Thực hành Lab', c.wAssignment, 'grn'], ['Thi giữa kỳ', c.wMidterm, 'amb'], ['Thi kết thúc học phần', c.wFinal, 'red']];
  const tc = teach[c.id] || {};
  $('noSel').style.display = 'none';
  $('detail').style.display = 'block';
  $('detail').innerHTML = `
    <div><span class="tag s-graduated">${esc(c.code)}</span>
      <span class="tag ${c.status === 'active' ? 's-active' : 's-ended'}">${c.status === 'active' ? 'Đang giảng dạy' : 'Ngưng giảng dạy'}</span></div>
    <h2>${esc(c.name)}</h2>
    <div class="mut">${esc(c.description)}<br>${CAT[c.category]} • ${c.isRequired ? 'Bắt buộc' : 'Tự chọn'} • ${esc(c.department)}<br>${esc(tc.termLabel || 'Chưa có học kỳ')} • GV phụ trách: ${esc(tc.lecturerName || 'Chưa phân công')}</div>

    <h4>Phân công giảng dạy</h4>
    <div class="assign">
      <select id="aTerm"><option value="">-- Học kỳ --</option>${teachOpts.terms.map((t) => `<option value="${t.id}" ${tc.termId == t.id ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
      <select id="aLec"><option value="">-- Giảng viên phụ trách --</option>${teachOpts.employees.map((e) => `<option value="${e.id}" ${tc.lecturerId == e.id ? 'selected' : ''}>${esc(e.code)} - ${esc(e.name)}</option>`).join('')}</select>
      <button id="btnAssign" class="primary">Lưu phân công</button></div>

    <div style="margin-top:10px"><button id="btnEdit">Chỉnh sửa</button>
      <span class="tag ${c.syllabusApproved ? 's-active' : 's-suspended'}" style="margin-left:6px">${c.syllabusApproved ? 'Đề cương đã nghiệm thu' : 'Đề cương chưa nghiệm thu'}</span></div>

    <h4>Cơ cấu khối lượng (${c.credits} tín chỉ)</h4>
    <div class="scorebox"><div><b>${c.theoryCredits * 15}</b><span>Tiết lý thuyết</span></div><div><b>${c.practiceCredits * 30}</b><span>Tiết thực hành</span></div><div><b>${c.credits * 30}</b><span>Giờ tự học</span></div></div>

    <h4>Điều kiện ràng buộc</h4>
    <div class="hint-txt"><b>Tiên quyết</b>: phải ĐẠT môn này mới được đăng ký <b>${esc(c.code)}</b>.<br>
      <b>Học trước</b>: phải ĐÃ HỌC môn này (không cần đạt).</div>
    ${c.prerequisites.length ? `<div class="chain">
      ${c.prerequisites.map((p) => `<span class="chip t-${p.type}" title="${esc(p.name)}">${esc(p.code)}</span>`).join('')}
      <span class="arrow">→</span><span class="chip me">${esc(c.code)}</span></div>` : ''}
    ${c.prerequisites.map((p) => `<div class="pre"><span class="tag t-${p.type}">${p.type === 'prerequisite' ? 'TIÊN QUYẾT' : 'HỌC TRƯỚC'}</span>
      <span class="grow"><b>${esc(p.code)}</b> - ${esc(p.name)}</span><button class="sm" data-rm="${p.id}" title="Gỡ điều kiện">Gỡ</button></div>`).join('') || '<div class="mut">Môn này không yêu cầu điều kiện nào.</div>'}
    <div class="pre-add">
      <select id="preSel"><option value="">-- Chọn môn điều kiện --</option>${courseList.filter((x) => !used.has(x.id)).map((x) => `<option value="${x.id}">${esc(x.code)} - ${esc(x.name)}</option>`).join('')}</select>
      <div class="pre-add-row">
        <select id="preType"><option value="prerequisite">Tiên quyết</option><option value="prior">Học trước</option></select>
        <button id="btnAddPre" class="primary">+ Thêm điều kiện</button></div></div>

    <h4>Lớp học phần & sĩ số</h4>
    <div id="secBox" class="mut">Đang tải...</div>
    <h4>Sinh viên đăng ký <span id="stCount" class="tag s-graduated">…</span></h4>
    <div class="assign">
      <select id="stSec"></select>
      <div class="pre-add-row st-row"><input id="stCodeAdd" placeholder="Mã sinh viên"><button id="btnAddSt" class="primary">+ Thêm</button></div></div>
    <div id="stList" class="st-list"></div>

    <h4>Cơ cấu điểm đánh giá</h4>
    ${w.map(([n, v, cl]) => `<div class="wrow"><div class="l"><span>${n}</span><b>${v}%</b></div><div class="progress ${cl}"><i style="width:${v}%"></i></div></div>`).join('')}`;
  loadStudents(c.id);
  load();
}

async function loadStudents(id) {
  try {
    const [secs, list] = await Promise.all([api(`${API}/${id}/sections`), api(`${API}/${id}/students`)]);
    $('secBox').innerHTML = secs.length ? secs.map((s) => `<div class="pre"><span class="grow"><b>${esc(s.code)}</b>
        <small>${esc(s.termLabel)} • ${esc(s.lecturerName || 'Chưa có GV')}</small></span>
        <span class="tag ${s.enrolled >= s.maxStudents ? 's-suspended' : 's-active'}">${s.enrolled}/${s.maxStudents} SV</span></div>`).join('')
      : 'Chưa có lớp học phần. Hãy chọn học kỳ + giảng viên ở mục "Phân công giảng dạy" rồi bấm Lưu.';
    $('stSec').innerHTML = secs.length ? secs.map((s) => `<option value="${s.id}">${esc(s.code)} (${s.enrolled}/${s.maxStudents})</option>`).join('') : '<option value="">-- Chưa có lớp --</option>';
    $('stCount').textContent = `${list.length} sinh viên`;
    $('stList').innerHTML = list.length ? list.map((s) => `<div class="pre"><span class="grow"><b>${esc(s.code)}</b> - ${esc(s.name)}
        <small>${esc(s.className || '')} • ${esc(s.sectionCode)}${s.isPassed === null ? '' : s.isPassed ? ' • Đạt' : ' • Chưa đạt'}</small></span>
        <button class="sm" data-rmst="${s.id}">Gỡ</button></div>`).join('') : '<div class="mut">Chưa có sinh viên nào.</div>';
  } catch (e) { $('stCount').textContent = '—'; $('stList').innerHTML = `<div class="mut">${esc(e.message)}</div>`; }
}

$('detail').onclick = async (e) => {
  try {
    if (e.target.id === 'btnEdit') return openModal(editing);
    if (e.target.id === 'btnAssign') {
      await api(`/course-teachings/${current}`, { method: 'PATCH', body: JSON.stringify({ termId: $('aTerm').value || null, lecturerId: $('aLec').value || null }) });
      await loadTeach(); await showDetail(current); return toast('Đã lưu phân công giảng dạy');
    }
    if (e.target.id === 'btnAddSt') {
      const code = $('stCodeAdd').value.trim(); if (!code) return toast('Vui lòng nhập mã sinh viên', false);
      await api(`${API}/${current}/students`, { method: 'POST', body: JSON.stringify({ studentCode: code, sectionId: +$('stSec').value || null }) });
      await showDetail(current); return toast('Đã thêm sinh viên');
    }
    if (e.target.dataset.rmst) {
      await api(`${API}/${current}/students/${e.target.dataset.rmst}`, { method: 'DELETE' });
      await showDetail(current); return toast('Đã gỡ sinh viên');
    }
    if (e.target.dataset.rm) { await api(`${API}/${current}/prerequisites/${e.target.dataset.rm}`, { method: 'DELETE' }); }
    else if (e.target.id === 'btnAddPre') {
      const id = +$('preSel').value; if (!id) return toast('Vui lòng chọn môn điều kiện', false);
      await api(`${API}/${current}/prerequisites`, { method: 'POST', body: JSON.stringify({ prerequisiteId: id, type: $('preType').value }) });
    } else return;
    await Promise.all([showDetail(current), loadStats()]); toast('Đã cập nhật điều kiện ràng buộc cho ' + editing.code);
  } catch (err) { toast(err.message, false); }
};

// ----- Modal thêm / sửa
const open = (id) => $(id).classList.add('show');
const closeAll = () => document.querySelectorAll('.overlay').forEach((m) => m.classList.remove('show'));
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeAll));
const sumW = () => { const s = [...document.querySelectorAll('.w')].reduce((a, i) => a + (+i.value || 0), 0); $('wSum').textContent = `Tổng trọng số: ${s}% ${s === 100 ? '(hợp lệ)' : '(phải bằng 100%)'}`; $('wSum').style.color = s === 100 ? 'var(--ok)' : 'var(--err)'; };
document.querySelectorAll('.w').forEach((i) => (i.oninput = sumW));

function openModal(c) {
  $('mTitle').textContent = c ? `Chỉnh sửa ${c.code}` : 'Thêm môn học mới';
  const d = c || { code: '', name: '', description: '', department: '', category: 'major', theoryCredits: 2, practiceCredits: 1, wAttendance: 10, wAssignment: 20, wMidterm: 20, wFinal: 50, isRequired: true, syllabusApproved: false, status: 'active' };
  $('fCode').value = d.code; $('fName').value = d.name; $('fDesc').value = d.description || ''; $('fDepartment').value = d.department;
  $('fCategory').value = d.category; $('fTheory').value = d.theoryCredits; $('fPractice').value = d.practiceCredits;
  $('wAtt').value = d.wAttendance; $('wAss').value = d.wAssignment; $('wMid').value = d.wMidterm; $('wFin').value = d.wFinal;
  $('fTerm').value = (c && teach[c.id]?.termId) || ''; $('fLecturer').value = (c && teach[c.id]?.lecturerId) || '';
  $('fRequired').checked = d.isRequired; $('fApproved').checked = d.syllabusApproved; $('fStat').value = d.status;
  $('eCourse').style.display = 'none'; $('btnSave').dataset.id = c ? c.id : ''; sumW(); open('mCourse');
}
$('btnAdd').onclick = () => openModal(null);
$('btnSave').onclick = async () => {
  const id = $('btnSave').dataset.id;
  const body = {
    code: $('fCode').value, name: $('fName').value, description: $('fDesc').value, department: $('fDepartment').value,
    category: $('fCategory').value, theoryCredits: +$('fTheory').value, practiceCredits: +$('fPractice').value,
    wAttendance: +$('wAtt').value, wAssignment: +$('wAss').value, wMidterm: +$('wMid').value, wFinal: +$('wFin').value,
    isRequired: $('fRequired').checked, syllabusApproved: $('fApproved').checked, status: $('fStat').value,
  };
  try {
    const saved = await api(id ? `${API}/${id}` : API, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    await api(`/course-teachings/${saved.id}`, { method: 'PATCH', body: JSON.stringify({ termId: $('fTerm').value || null, lecturerId: $('fLecturer').value || null }) });
    await loadTeach();
    closeAll(); toast(id ? 'Đã cập nhật môn học' : 'Đã thêm môn học');
    const o = await api(`${API}/options`); courseList = o.courses;
    await Promise.all([loadStats(), showDetail(saved.id)]);
  } catch (e) { $('eCourse').textContent = e.message; $('eCourse').style.display = 'block'; }
};

$('rows').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) showDetail(+tr.dataset.id).catch((x) => toast(x.message, false)); };
$('pages').onclick = (e) => { if (e.target.dataset.p) { state.page = +e.target.dataset.p; load(); } };
$('q').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; load(); }, 300); };
[['fDept', 'department'], ['fCat', 'category'], ['fCredits', 'credits'], ['fStatus', 'status']].forEach(([id, key]) => {
  $(id).onchange = (e) => { state[key] = e.target.value; state.page = 1; load(); };
});
init().catch((e) => toast(e.message, false));