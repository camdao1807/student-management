import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;

/** Phân công CVHT còn hiệu lực hôm nay: đã bắt đầu và chưa kết thúc */
const NOW = `a.start_date <= CURDATE() AND (a.end_date IS NULL OR a.end_date >= CURDATE())`;
const ADVISING_COUNT = `(SELECT COUNT(*) FROM advisor_classe_sections a WHERE a.employee_id = e.id AND ${NOW})`;
/** Tài khoản đăng nhập của giảng viên: users.ref_code = employees.employee_code, role = advisor */
const ACCOUNT_COUNT = `(SELECT COUNT(*) FROM users u WHERE u.ref_code = e.employee_code AND u.role = 'advisor')`;

const STATUS_SQL = `(CASE
  WHEN a.start_date > CURDATE() THEN 'upcoming'
  WHEN a.end_date IS NOT NULL AND a.end_date < CURDATE() THEN 'ended'
  ELSE 'active' END)`;

const LIST_SQL = `
  SELECT e.id, e.employee_code AS code, e.full_name AS name, e.email, e.is_active AS isActive,
         ${ADVISING_COUNT} AS advisingCount, ${ACCOUNT_COUNT} AS accountCount
  FROM employees e`;

/** Quản lý hồ sơ giảng viên (bảng employees). Không xóa cứng: chỉ khóa / mở khóa. */
@Injectable()
export class LecturersService {
  constructor(private readonly ds: DataSource) {}

  private row(r: any) {
    const { accountCount, ...rest } = r;
    return { ...rest, id: Number(r.id), isActive: !!r.isActive, advisingCount: Number(r.advisingCount), hasAccount: Number(accountCount) > 0 };
  }

  async stats() {
    const [r] = await this.ds.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(e.is_active = 1), 0) AS active,
              COALESCE(SUM(e.is_active = 0), 0) AS locked,
              COALESCE(SUM(${ADVISING_COUNT} > 0), 0) AS advising
       FROM employees e`);
    return { total: Number(r.total), active: Number(r.active), locked: Number(r.locked), advising: Number(r.advising) };
  }

  async findAll(q: any) {
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
    const where: string[] = ['1=1'];
    const params: any[] = [];
    const search = String(q.search ?? '').trim();
    if (search) {
      const k = `%${search}%`;
      where.push('(e.employee_code LIKE ? OR e.full_name LIKE ? OR e.email LIKE ?)');
      params.push(k, k, k);
    }
    if (q.status === 'active') where.push('e.is_active = 1');
    else if (q.status === 'locked') where.push('e.is_active = 0');
    if (q.advising === 'yes') where.push(`${ADVISING_COUNT} > 0`);
    else if (q.advising === 'no') where.push(`${ADVISING_COUNT} = 0`);
    const w = ' WHERE ' + where.join(' AND ');

    const [{ total }] = await this.ds.query(`SELECT COUNT(*) AS total FROM employees e ${w}`, params);
    const items = await this.ds.query(`${LIST_SQL} ${w} ORDER BY e.employee_code LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    return { items: items.map((r: any) => this.row(r)), total: Number(total), page, limit };
  }

  /** Kiểm tra trùng mã / email khi đang nhập (excludeId: bỏ qua chính giảng viên đang sửa). */
  async check(q: any) {
    const exceptId = Number(q.excludeId) || 0;
    const code = String(q.code ?? '').trim();
    const email = String(q.email ?? '').trim();
    let codeTaken = false;
    let emailTaken = false;
    if (code) {
      const [c] = await this.ds.query(`SELECT id FROM employees WHERE employee_code = ? AND id <> ? LIMIT 1`, [code, exceptId]);
      codeTaken = !!c;
    }
    if (email) {
      const [m] = await this.ds.query(`SELECT id FROM employees WHERE email = ? AND id <> ? LIMIT 1`, [email, exceptId]);
      emailTaken = !!m;
    }
    return { codeTaken, emailTaken };
  }

  async findOne(id: number) {
    const [r] = await this.ds.query(`${LIST_SQL} WHERE e.id = ?`, [id]);
    if (!r) throw new NotFoundException('Không tìm thấy giảng viên');
    return this.row(r);
  }

  async detail(id: number) {
    const emp = await this.findOne(id);
    const [acc] = await this.ds.query(
      `SELECT u.username, u.is_active AS isActive, DATE_FORMAT(u.created_at, '%Y-%m-%d') AS createdAt
       FROM users u WHERE u.ref_code = ? AND u.role = 'advisor' LIMIT 1`, [emp.code]);
    const advising = await this.ds.query(
      `SELECT a.id, c.class_code AS classCode, c.class_name AS className,
              DATE_FORMAT(a.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(a.end_date, '%Y-%m-%d') AS endDate,
              ${STATUS_SQL} AS status,
              (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.deleted_at IS NULL) AS studentCount
       FROM advisor_classe_sections a JOIN student_classes c ON c.id = a.student_class_id
       WHERE a.employee_id = ? ORDER BY a.start_date DESC, a.id DESC`, [id]);

    // Lớp học phần đang giảng dạy: lấy mã/tên môn từ courses nếu đã ánh xạ, không thì dùng subjects
    let sections: any[] = [];
    try {
      sections = await this.ds.query(
        `SELECT cs.id, cs.section_code AS sectionCode,
                COALESCE(co.course_code, s.subject_code) AS subjectCode, COALESCE(co.name, s.subject_name) AS subjectName,
                cs.day_of_week AS dayOfWeek, cs.start_period AS startPeriod, cs.end_period AS endPeriod, cs.room,
                (SELECT COUNT(*) FROM enrollments en WHERE en.section_id = cs.id AND en.status = 'enrolled') AS studentCount
         FROM class_sections cs
         JOIN subjects s ON s.id = cs.subject_id
         LEFT JOIN courses co ON co.id = s.course_id
         WHERE cs.employee_id = ? AND cs.is_active = 1 AND cs.deleted_at IS NULL
         ORDER BY cs.section_code`, [id]);
    } catch (_) { sections = []; }

    return {
      ...emp,
      account: acc ? { username: acc.username, isActive: !!acc.isActive, createdAt: acc.createdAt } : null,
      advising: advising.map((r: any) => ({ ...r, studentCount: Number(r.studentCount) })),
      sections: sections.map((r: any) => ({ ...r, studentCount: Number(r.studentCount) })),
    };
  }

  async create(b: any) {
    const v = this.validate(b);
    await this.assertFree(v.code, v.email);
    try {
      const res = await this.ds.query(
        `INSERT INTO employees (employee_code, full_name, email, is_active) VALUES (?, ?, ?, 1)`, [v.code, v.name, v.email]);
      return this.findOne(res.insertId);
    } catch (e) { this.rethrow(e); }
  }

  async update(id: number, b: any) {
    const cur = await this.findOne(id);
    const v = this.validate({
      employeeCode: b?.employeeCode ?? cur.code,
      fullName: b?.fullName ?? cur.name,
      email: b?.email ?? cur.email,
    });
    // Mã giảng viên là khóa liên kết với tài khoản đăng nhập (users.ref_code), nên đã có tài khoản thì không đổi mã
    if (v.code.toUpperCase() !== String(cur.code).toUpperCase() && cur.hasAccount) {
      throw new ConflictException('Giảng viên đã có tài khoản đăng nhập nên không thể đổi mã');
    }
    await this.assertFree(v.code, v.email, id);
    try {
      await this.ds.transaction(async (m) => {
        await m.query(`UPDATE employees SET employee_code = ?, full_name = ?, email = ? WHERE id = ?`, [v.code, v.name, v.email, id]);
        // Đồng bộ họ tên, email sang tài khoản đăng nhập
        await m.query(`UPDATE users SET full_name = ?, email = ? WHERE ref_code = ? AND role = 'advisor'`, [v.name, v.email, cur.code]);
      });
    } catch (e) { this.rethrow(e); }
    return this.findOne(id);
  }

  /** Khóa / mở khóa giảng viên cùng tài khoản đăng nhập. Phân công cũ vẫn được giữ nguyên. */
  async setActive(id: number, active: boolean) {
    const cur = await this.findOne(id);
    if (cur.isActive === active) return cur;
    if (!active) {
      const [r] = await this.ds.query(
        `SELECT COUNT(*) AS n FROM advisor_classe_sections WHERE employee_id = ? AND (end_date IS NULL OR end_date >= CURDATE())`, [id]);
      if (Number(r.n) > 0) {
        throw new ConflictException(`Giảng viên còn ${Number(r.n)} phân công CVHT chưa kết thúc. Hãy kết thúc phân công trước khi khóa.`);
      }
    }
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE employees SET is_active = ? WHERE id = ?`, [active ? 1 : 0, id]);
      await m.query(`UPDATE users SET is_active = ? WHERE ref_code = ? AND role = 'advisor'`, [active ? 1 : 0, cur.code]);
    });
    return this.findOne(id);
  }

  private validate(b: any) {
    const code = String(b?.employeeCode ?? '').trim();
    const name = String(b?.fullName ?? '').replace(/\s+/g, ' ').trim();
    const email = String(b?.email ?? '').trim().toLowerCase();
    if (!code) throw new BadRequestException('Vui lòng nhập mã giảng viên');
    if (code.length > 30 || !CODE_RE.test(code)) {
      throw new BadRequestException('Mã giảng viên chỉ gồm chữ, số và các ký tự . _ - (tối đa 30 ký tự)');
    }
    if (!name) throw new BadRequestException('Vui lòng nhập họ tên');
    if (name.length > 150) throw new BadRequestException('Họ tên tối đa 150 ký tự');
    if (!email) throw new BadRequestException('Vui lòng nhập email');
    if (email.length > 150 || !EMAIL_RE.test(email)) throw new BadRequestException('Email không đúng định dạng');
    return { code: code.toUpperCase(), name, email };
  }

  private async assertFree(code: string, email: string, exceptId = 0) {
    const [c] = await this.ds.query(`SELECT id FROM employees WHERE employee_code = ? AND id <> ? LIMIT 1`, [code, exceptId]);
    if (c) throw new ConflictException(`Mã giảng viên ${code} đã tồn tại`);
    const [m] = await this.ds.query(`SELECT id FROM employees WHERE email = ? AND id <> ? LIMIT 1`, [email, exceptId]);
    if (m) throw new ConflictException(`Email ${email} đã được dùng cho giảng viên khác`);
  }

  private rethrow(e: any): never {
    if (e?.errno === 1062) {
      throw new ConflictException(String(e.sqlMessage || '').includes('email') ? 'Email đã được dùng cho giảng viên khác' : 'Mã giảng viên đã tồn tại');
    }
    throw e;
  }
}
