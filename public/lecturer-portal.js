const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => (d ? d.split('-').reverse().join('/') : '');
const SUB = { assigned: 'Đã phân công', completed: 'Đã hoàn thành' };

(async function init() {
  const me = Auth.user() || {};
  const fallback = me.fullName || me.full_name || me.username || 'thầy/cô';
  try {
    const res = await fetch('/lecturer-portal/overview');
    const d = await res.json();
    if (!res.ok) throw new Error(d.message || 'Không tải được dữ liệu');
    const name = d.lecturer?.name || fallback;
    $('pHello').textContent = `Chào ${name} 👋`;
    $('pTerm').textContent = `Học kỳ hiện tại: ${d.term?.label || '—'}`;
    $('cSections').textContent = d.stats.sections; $('cClasses').textContent = d.stats.advisorClasses; $('cStudents').textContent = d.stats.advisorStudents;
    $('cSectionsSub').textContent = `${d.stats.sectionStudents} sinh viên theo học`;
    if (!d.lecturer) $('tSubs').innerHTML = '<div class="lp-empty">Tài khoản này chưa gắn với hồ sơ giảng viên (mã đăng nhập cần trùng mã giảng viên).</div>';
    $('tSections').innerHTML = d.sections.length ? d.sections.map((r) => `<tr><td><span class="lp-code">${esc(r.code)}</span></td><td><b>${esc(r.subjectName)}</b></td><td>${esc(r.schedule || '—')}</td><td>${esc(r.room || '—')}</td><td>${r.studentCount} SV</td></tr>`).join('')
      : '<tr><td colspan="5" class="lp-empty">Chưa có lớp học phần nào trong học kỳ này.</td></tr>';
    $('tClasses').innerHTML = d.advisorClasses.length ? d.advisorClasses.map((r) => `<tr><td><span class="lp-code">${esc(r.code)}</span></td><td><b>${esc(r.name)}</b></td><td>${esc(r.major || '—')}</td><td>${esc(r.academicYear || '—')}</td><td>${r.studentCount} SV</td></tr>`).join('')
      : '<tr><td colspan="5" class="lp-empty">Thầy/cô chưa được phân công làm cố vấn học tập lớp nào.</td></tr>';
    if (d.lecturer) $('tSubs').innerHTML = d.substitutions.length ? d.substitutions.map((r) => `<div class="lp-sub"><span><b>${fmt(r.date)}</b> · <span class="lp-code">${esc(r.sectionCode)}</span> ${esc(r.subjectName)}</span><span>${SUB[r.status] || ''}</span></div>`).join('')
      : '<div class="lp-empty">Không có lịch dạy thay sắp tới.</div>';
  } catch (e) {
    $('pHello').textContent = `Chào ${fallback} 👋`;
    $('tSections').innerHTML = `<tr><td colspan="5" class="lp-empty">${esc(e.message)}</td></tr>`;
  }
})();