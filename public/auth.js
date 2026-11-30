const _ICON = {
  home: '<path d="M3 11 12 3l9 8v10H3z"/>',
  check: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m9 12 2 2 4-4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M17 11l2 2 4-4"/>',
  classes: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5a3 3 0 0 1 0 6M21 20c0-2.5-1.5-4.6-3.5-5.5"/>',
  list: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
};

const Auth = {
  token: () => localStorage.getItem('token'),
  /** Chữ cái avatar: 2 chữ cuối của họ tên (giống Cổng sinh viên), VD 'Đào Thị Huyền Trang' -> 'HT' */
  initials: (name) => String(name || '').trim().split(/\s+/).slice(-2).map((w) => w[0]).join('').toUpperCase() || '?',
  user: () => JSON.parse(localStorage.getItem('user') || 'null'),
  save(data) {
    localStorage.setItem('token', data.accessToken);
    localStorage.setItem('user', JSON.stringify(data.user));
  },
  logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    location.href = '/login.html';
  },
  home(role) {
    return role === 'student' ? 'student-portal.html' : role === 'advisor' ? 'lecturer-portal.html' : 'student.html';
  },
  /** Gọi ở đầu mỗi trang: Auth.require(['admin','staff','advisor']) */
  require(roles) {
    const u = this.user();
    if (!this.token() || !u) return this.logout();
    if (roles && !roles.includes(u.role)) {
      alert('Tài khoản này không có quyền truy cập trang này');
      this.logout(); // đăng xuất thay vì chuyển trang, tránh vòng lặp
    }
  },
  /** Ẩn mục menu không đúng quyền */
  applyMenu() {
    const u = this.user();
    if (!u) return;
    const staffPages = [
      'dashboard.html', 'student.html', 'faculty.html', 'student-classes.html',
      'advisor-classe-sections.html', 'courses.html', 'grades.html', 'attendance.html',
      'student-status.html', 'user.html',
    ];
    const allowed = {
      admin: [...staffPages, 'accounts.html', 'announcements.html'],
      staff: [...staffPages, 'announcements.html'],
      // Giảng viên: không vào các trang quản trị (khoa, phân công giảng viên, môn học)
      advisor: ['lecturer-portal.html', ...staffPages].filter((p) => !['faculty.html', 'advisor-classe-sections.html', 'courses.html'].includes(p)),
      student: ['student-portal.html'],
    }[u.role] || [];
    document.querySelectorAll('aside a').forEach((a) => {
      const raw = a.getAttribute('href') || '';
      // Link nội bộ (#home, #register...) hoặc rỗng thì giữ nguyên
      if (!raw || raw.startsWith('#')) return;
      const href = raw.split('/').pop();
      if (!allowed.includes(href)) a.style.display = 'none';
    });
    // Mục chưa có trang (href="#") chỉ admin mới thấy
    if (u.role !== 'admin') {
      document.querySelectorAll('aside a[href="#"]').forEach((a) => (a.style.display = 'none'));
    }
  },
  /** Menu của Cổng giảng viên: [href, nhãn, icon]; phần tử chỉ có 1 giá trị là tiêu đề nhóm */
  lecturerNav: [
    ['lecturer-portal.html', 'Trang chủ', _ICON.home],
    ['GIẢNG DẠY'],
    ['attendance.html', 'Điểm danh lớp học phần', _ICON.check],
    ['grades.html', 'Nhập điểm', _ICON.chart],
    ['LỚP PHỤ TRÁCH'],
    ['student.html', 'Sinh viên phụ trách', _ICON.users],
    ['student-classes.html', 'Lớp học', _ICON.classes],
    ['student-status.html', 'Trạng thái học vụ', _ICON.list],
    ['dashboard.html', 'Thống kê & báo cáo', _ICON.grid],
    ['TÀI KHOẢN'],
    ['user.html', 'Tài khoản của tôi', _ICON.user],
  ],
  /** Giảng viên (advisor): mọi trang quản lý dùng chung khung "Cổng giảng viên" như trang chủ giảng viên */
  applyShell() {
    const u = this.user();
    const side = document.querySelector('aside.sidebar') || document.querySelector('.sidebar');
    if (!u || u.role !== 'advisor' || !side || side.dataset.shell === 'lecturer') return;
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const here = location.pathname.split('/').pop() || '';
    const name = u.fullName || u.full_name || u.username || 'Giảng viên';
    const items = this.lecturerNav.map(([href, label, icon]) => (icon === undefined
      ? `<div class="nav-title">${href}</div>`
      : `<a class="nav-item${href === here ? ' active' : ''}" href="${href}"><svg viewBox="0 0 24 24">${icon}</svg><span>${label}</span></a>`)).join('');
    side.innerHTML =
      '<div class="brand"><div class="logo">GV</div><div><div class="brand-name">Cổng giảng viên</div><div class="brand-sub">Dành cho giảng viên</div></div></div>' +
      items +
      `<div class="side-user"><div class="avatar">${esc(this.initials(name))}</div><div><b>${esc(name)}</b><span>${esc(u.refCode || u.username || '')}</span></div></div>`;
    side.dataset.shell = 'lecturer';
    const crumb = document.querySelector('.topbar .crumb');
    if (crumb) {
      const b = crumb.querySelector('b');
      crumb.innerHTML = `<a href="lecturer-portal.html">Cổng giảng viên</a> / ${b ? b.outerHTML : ''}`;
    }
    // Giảng viên chỉ thấy số liệu thuộc phạm vi phụ trách: đổi nhãn "toàn trường" và ẩn thẻ số giảng viên toàn trường
    const content = document.querySelector('.content');
    if (content) {
      const swap = () => {
        const w = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const r = n.nodeValue.replace(/Toàn trường/g, 'Lớp phụ trách').replace(/toàn trường/g, 'thuộc phạm vi phụ trách');
          if (r !== n.nodeValue) n.nodeValue = r;
        }
      };
      swap();
      new MutationObserver(swap).observe(content, { childList: true, subtree: true });
    }
    const empCard = document.querySelector('.metric-employees');
    if (empCard) empCard.style.display = 'none';
    // Giảng viên không được thêm lớp vào bảng điểm (chỉ admin / staff)
    const enroll = document.getElementById('btnEnroll');
    if (enroll) enroll.style.display = 'none';
    // Giảng viên chỉ làm việc với học kỳ hiện tại: ẩn bảng xu hướng điểm qua các học kỳ ở trang Nhập điểm
    const trend = document.getElementById('trendRows');
    if (trend && trend.closest('.panel')) trend.closest('.panel').style.display = 'none';
    // Giảng viên không được thêm sinh viên (nút ở Dashboard)
    document.querySelectorAll('a, button').forEach((el) => {
      if (/Thêm sinh viên mới/.test(el.textContent)) el.style.display = 'none';
    });
  },
  /** Chuông thông báo của giảng viên: nhắc việc từ /lecturer-portal/notices (tính lại mỗi lần tải trang và mỗi lần mở chuông) */
  initBell(esc, userMenu) {
    const btn = document.getElementById('abBtn');
    const menu = document.getElementById('abMenu');
    const dot = document.getElementById('abDot');
    const ICON = {
      warn: '<svg viewBox="0 0 24 24"><path d="M12 8v5m0 3h.01M10.3 3.9L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/></svg>',
      info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    };
    const render = (items) => {
      dot.textContent = items.length > 9 ? '9+' : String(items.length);
      dot.hidden = !items.length;
      menu.innerHTML = '<h4>Nhắc việc</h4>' + (items.length
        ? items.map((n) => `<a class="ab-item ${n.type === 'warn' ? 'warn' : 'info'}" href="${esc(n.href)}"><span class="ab-ico">${ICON[n.type] || ICON.info}</span><span><b>${esc(n.title)}</b><span class="ab-text">${esc(n.text)}</span></span></a>`).join('')
        : '<div class="ab-empty">Không có việc cần xử lý.</div>');
    };
    const load = async () => {
      try {
        const res = await fetch('/lecturer-portal/notices');
        if (!res.ok) return;
        render((await res.json()).items || []);
      } catch (_) { /* không tải được thì để chuông trống */ }
    };
    render([]);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      userMenu.classList.remove('show');
      menu.classList.toggle('show');
      if (menu.classList.contains('show')) load();
    });
    menu.addEventListener('click', (e) => e.stopPropagation());
    load();
  },
  /** Khu vực người dùng ở góc phải: avatar + tên + mã, bấm mở menu (Tài khoản của tôi, Đăng xuất), cùng kiểu với Cổng sinh viên */
  renderUser() {
    const u = this.user();
    const box = document.getElementById('userArea') || document.querySelector('.user-area'); // trang nào quên id vẫn hiện tên + nút Đăng xuất
    if (!u || !box) return;
    if (box.querySelector('#topName')) return; // trang tự vẽ khu vực người dùng (Cổng sinh viên dùng setWho) thì không ghi đè
    const name = u.fullName || u.full_name || u.username || 'Tài khoản';
    const code = u.refCode || u.username || '';
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    if (!document.getElementById('authUserStyle')) {
      const st = document.createElement('style');
      st.id = 'authUserStyle';
      st.textContent = `
.au-wrap{position:relative}
.au-btn{display:flex;align-items:center;gap:10px;padding:6px 14px 6px 8px;border-radius:14px;background:#f1f5fb;cursor:pointer;user-select:none}
.au-btn:hover{background:#e8eefa}
.au-meta{display:flex;flex-direction:column;line-height:1.25;text-align:left}
.au-meta b{font-size:14px;color:#0f172a}
.au-meta span{font-size:12px;color:#64748b}
.au-menu{display:none;position:absolute;right:0;top:calc(100% + 8px);min-width:210px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 8px 24px rgba(15,23,42,.12);padding:6px;z-index:100}
.au-menu.show{display:block}
.au-menu a{display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:8px;color:#0f172a;text-decoration:none;font-size:14px;background:none;border:0}
.au-menu a:hover{background:#f1f5f9}
.ab-wrap{position:relative}
.ab-btn{position:relative;width:42px;height:42px;padding:0;border-radius:12px;border:1px solid #e5e9f2;background:#fff;display:grid;place-items:center;cursor:pointer;color:#64748b}
.ab-btn:hover{color:#2563eb}
.ab-btn svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ab-dot{position:absolute;top:-6px;right:-6px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#dc2626;color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center}
.ab-dot[hidden]{display:none}
.ab-menu{display:none;position:absolute;right:0;top:50px;width:350px;max-width:calc(100vw - 32px);max-height:70vh;overflow:auto;background:#fff;border:1px solid #e5e9f2;border-radius:14px;box-shadow:0 12px 32px rgba(15,23,42,.14);padding:10px;z-index:100}
.ab-menu.show{display:block}
.ab-menu h4{margin:4px 6px 8px;font-size:14px;color:#0f172a}
.ab-item{display:flex;gap:12px;align-items:flex-start;padding:10px 8px;border-radius:10px;color:inherit;text-decoration:none}
.ab-item:hover{background:#f1f5f9}
.ab-ico{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;flex:none}
.ab-ico svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ab-item.warn .ab-ico{background:#fef2f2;color:#dc2626}
.ab-item.info .ab-ico{background:#eff6ff;color:#2563eb}
.ab-item b{display:block;font-size:14px;color:#0f172a}
.ab-text{display:block;font-size:13px;color:#64748b;margin-top:2px;line-height:1.45}
.ab-empty{padding:18px 8px;text-align:center;color:#64748b;font-size:13px}
.au-menu svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}`;
      document.head.appendChild(st);
    }
    const isLecturer = u.role === 'advisor';
    box.innerHTML =
      (isLecturer
        ? '<div class="ab-wrap"><button class="ab-btn" id="abBtn" type="button" aria-label="Thông báo"><svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg><span class="ab-dot" id="abDot" hidden>0</span></button><div class="ab-menu" id="abMenu"></div></div>'
        : '') +
      '<div class="au-wrap">' +
      `<div class="au-btn" id="auBtn" role="button" tabindex="0"><div class="avatar">${esc(this.initials(name))}</div>` +
      `<div class="au-meta"><b>${esc(name)}</b><span>${esc(code)}</span></div></div>` +
      '<div class="au-menu" id="auMenu">' +
      '<a href="/user.html"><svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>Tài khoản của tôi</a>' +
      '<a href="#" id="logoutLink"><svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>Đăng xuất</a>' +
      '</div></div>';
    const btn = document.getElementById('auBtn');
    const menu = document.getElementById('auMenu');
    const bell = document.getElementById('abMenu'); // chỉ có với giảng viên
    const closeAll = () => { menu.classList.remove('show'); if (bell) bell.classList.remove('show'); };
    const toggleUser = () => { if (bell) bell.classList.remove('show'); menu.classList.toggle('show'); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleUser(); });
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleUser(); } });
    document.addEventListener('click', closeAll);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
    if (isLecturer) this.initBell(esc, menu);
    document.getElementById('logoutLink').addEventListener('click', (e) => {
      e.preventDefault();
      Auth.logout();
    });
  },
};

/* Tự gắn token vào mọi request cùng domain + tự đăng xuất khi hết hạn,
   nên các trang cũ (student.html...) không cần sửa từng lệnh fetch. */
const _fetch = window.fetch.bind(window);
window.fetch = async (url, opts = {}) => {
  const isApi = typeof url === 'string' && !/^https?:\/\//.test(url) && !url.endsWith('.html');
  if (isApi && Auth.token()) {
    opts.headers = { ...(opts.headers || {}), Authorization: `Bearer ${Auth.token()}` };
  }
  const res = await _fetch(url, opts);
  if (isApi && res.status === 401 && !url.includes('/auth/login')) Auth.logout();
  return res;
};

if (document.querySelector('aside.sidebar')) Auth.applyShell(); // chạy sớm để không bị nháy khung cũ
document.addEventListener('DOMContentLoaded', () => {
  Auth.applyShell();
  Auth.applyMenu();
  Auth.renderUser();
});