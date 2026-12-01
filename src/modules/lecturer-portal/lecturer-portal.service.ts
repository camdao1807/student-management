import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ScopeService } from '../scope/scope.service';
import { LETTER_GPA } from '../grades/grades.constants';

const termLabel = (c: string) => { const [y, n] = c.split('-'); return `HK${n} ${y}-${Number(y) + 1}`; };
const scheduleOf = (d: number | null, a: number | null, b: number | null) => {
  if (!d) return null;
  const day = Number(d) === 8 ? 'Chủ nhật' : `Thứ ${d}`;
  return a && b ? `${day}, tiết ${a}-${b}` : day;
};
const marks = (a: number[]) => a.map(() => '?').join(',');

/** Khớp với trang điểm danh: 15 buổi, vắng quá 20% bị cấm thi => vắng không phép quá 3 buổi */
const TOTAL_SESSIONS = 15;
const BAN_RATE = 20;
const MAX_ABSENT = Math.floor((TOTAL_SESSIONS * BAN_RATE) / 100);

export interface PortalNotice { id: string; type: 'warn' | 'info'; title: string; text: string; href: string }

/** Dữ liệu trang chủ của Cổng giảng viên: lớp CVHT, lớp học phần đang dạy, lịch dạy thay sắp tới. */
@Injectable()
export class LecturerPortalService {
  private readonly log = new Logger(LecturerPortalService.name);

  constructor(private readonly ds: DataSource, private readonly scope: ScopeService) {}

  /** Một nhóm nhắc việc lỗi (ví dụ thiếu bảng) không làm mất các nhóm còn lại */
  private async safe(name: string, fn: () => Promise<void>) {
    try { await fn(); } catch (e: any) { this.log.warn(`notices/${name}: ${e?.message ?? e}`); }
  }

  /**
   * Nhắc việc cho chuông thông báo, tính trực tiếp từ dữ liệu (không lưu trạng thái đã đọc):
   *  1. buổi điểm danh chưa khóa sổ  2. hôm nay có lịch dạy mà chưa mở buổi
   *  3. sinh viên vắng quá 20%       4. thiếu điểm / chưa khóa sổ điểm
   *  5. lớp CVHT có sinh viên GPA thấp hoặc nợ môn
   */
  async notices(user: any): Promise<{ items: PortalNotice[] }> {
    if (user?.role === 'student') throw new ForbiddenException('Chức năng dành cho giảng viên');
    const sc = await this.scope.of(user);
    if (!sc.employeeId) return { items: [] }; // admin / staff hoặc tài khoản chưa gắn với giảng viên
    const items: PortalNotice[] = [];
    const cur = sc.currentSectionIds;

    if (cur.length) {
      const ph = marks(cur);

      // 1. Buổi điểm danh đang mở nhưng chưa khóa sổ
      await this.safe('open-sessions', async () => {
        const rows = await this.ds.query(
          `SELECT s.id, s.number, DATE_FORMAT(s.date, '%d/%m/%Y') AS date, cs.section_code AS code, sj.subject_name AS subjectName
           FROM attendance_sessions s JOIN class_sections cs ON cs.id = s.section_id JOIN subjects sj ON sj.id = cs.subject_id
           WHERE s.status = 'open' AND s.section_id IN (${ph}) ORDER BY s.date`, cur);
        rows.forEach((r: any) => items.push({
          id: `open-${r.id}`, type: 'warn', href: 'attendance.html',
          title: `Buổi ${r.number} lớp ${r.code} chưa khóa sổ`,
          text: `${r.subjectName} · ngày ${r.date}. Hãy lưu và khóa sổ điểm danh.`,
        }));
      });

      // 2a. Hôm nay có lịch dạy (lớp của mình) mà chưa mở buổi điểm danh
      await this.safe('today', async () => {
        const dow = new Date().getDay();
        const day = dow === 0 ? 8 : dow + 1; // cùng quy ước day_of_week: Thứ 2 = 2 ... Chủ nhật = 8
        const rows = await this.ds.query(
          `SELECT cs.id, cs.section_code AS code, sj.subject_name AS subjectName, cs.room, cs.day_of_week AS d, cs.start_period AS a, cs.end_period AS b,
                  (SELECT COUNT(*) FROM attendance_sessions x WHERE x.section_id = cs.id AND x.date = CURDATE()) AS opened
           FROM class_sections cs JOIN subjects sj ON sj.id = cs.subject_id
           WHERE cs.id IN (${ph}) AND cs.day_of_week = ?`, [...cur, day]);
        rows.filter((r: any) => !Number(r.opened)).forEach((r: any) => items.push({
          id: `today-${r.id}`, type: 'info', href: 'attendance.html',
          title: `Hôm nay có lịch dạy: ${r.code}`,
          text: `${r.subjectName} · ${scheduleOf(r.d, r.a, r.b)}${r.room ? ` · phòng ${r.room}` : ''}. Chưa mở buổi điểm danh.`,
        }));
      });

      // 3. Sinh viên vắng quá 20% (nguy cơ cấm thi)
      await this.safe('absent-risk', async () => {
        const rows = await this.ds.query(
          `SELECT cs.id, cs.section_code AS code, sj.subject_name AS subjectName, COUNT(*) AS n FROM (
             SELECT e.id AS enrollmentId, e.section_id AS sectionId
             FROM attendances a JOIN enrollments e ON e.id = a.enrollment_id AND e.status = 'enrolled'
             JOIN students st ON st.id = e.student_id AND st.deleted_at IS NULL
             WHERE a.status = 'absent' AND e.section_id IN (${ph})
             GROUP BY e.id, e.section_id HAVING COUNT(*) > ?
           ) x JOIN class_sections cs ON cs.id = x.sectionId JOIN subjects sj ON sj.id = cs.subject_id
           GROUP BY cs.id, cs.section_code, sj.subject_name`, [...cur, MAX_ABSENT]);
        rows.forEach((r: any) => items.push({
          id: `risk-${r.id}`, type: 'warn', href: 'attendance.html',
          title: `Lớp ${r.code}: ${r.n} sinh viên vắng quá ${BAN_RATE}%`,
          text: `${r.subjectName} · nguy cơ cấm thi, nên nhắc nhở sinh viên.`,
        }));
      });

      // 4. Thiếu điểm hoặc chưa khóa sổ điểm
      await this.safe('grades', async () => {
        const rows = await this.ds.query(
          `SELECT cs.id, cs.section_code AS code, sj.subject_name AS subjectName, COUNT(*) AS total,
                  SUM(g.id IS NULL OR g.letter_grade IS NULL) AS missing, SUM(g.id IS NOT NULL AND g.is_locked = 0) AS unlocked
           FROM class_sections cs JOIN subjects sj ON sj.id = cs.subject_id
           JOIN enrollments e ON e.section_id = cs.id AND e.status <> 'dropped'
           JOIN students st ON st.id = e.student_id AND st.deleted_at IS NULL
           LEFT JOIN grades g ON g.enrollment_id = e.id
           WHERE cs.id IN (${ph}) GROUP BY cs.id, cs.section_code, sj.subject_name ORDER BY cs.section_code`, cur);
        rows.forEach((r: any) => {
          const missing = Number(r.missing ?? 0);
          const unlocked = Number(r.unlocked ?? 0);
          if (missing > 0) {
            items.push({ id: `grade-${r.id}`, type: 'info', href: 'grades.html',
              title: `Lớp ${r.code}: ${missing}/${r.total} sinh viên chưa đủ điểm`, text: `${r.subjectName} · hãy nhập đủ điểm thành phần.` });
          } else if (unlocked > 0) {
            items.push({ id: `lock-${r.id}`, type: 'info', href: 'grades.html',
              title: `Sổ điểm lớp ${r.code} chưa khóa`, text: `${r.subjectName} · đã đủ điểm, có thể khóa sổ.` });
          }
        });
      });
    }

    // 2b. Hôm nay được phân công dạy thay
    await this.safe('substitute-today', async () => {
      const rows = await this.ds.query(
        `SELECT cs.id, cs.section_code AS code, sj.subject_name AS subjectName, cs.room, cs.start_period AS a, cs.end_period AS b,
                (SELECT COUNT(*) FROM attendance_sessions x WHERE x.section_id = cs.id AND x.date = CURDATE()) AS opened
         FROM substitute_teachings t JOIN class_sections cs ON cs.id = t.section_id JOIN subjects sj ON sj.id = cs.subject_id
         WHERE t.substitute_employee_id = ? AND t.teaching_date = CURDATE() AND t.status = 'assigned'`, [sc.employeeId]);
      rows.filter((r: any) => !Number(r.opened)).forEach((r: any) => items.push({
        id: `sub-${r.id}`, type: 'info', href: 'attendance.html',
        title: `Hôm nay bạn dạy thay: ${r.code}`,
        text: `${r.subjectName}${r.a && r.b ? ` · tiết ${r.a}-${r.b}` : ''}${r.room ? ` · phòng ${r.room}` : ''}. Chưa mở buổi điểm danh.`,
      }));
    });

    // 5. Lớp CVHT có sinh viên GPA thấp (< 2.0) hoặc còn nợ môn
    if (sc.advisorClassIds.length) {
      await this.safe('advisor-warnings', async () => {
        const rows = await this.ds.query(
          `SELECT c.id AS classId, c.class_code AS classCode, s.id AS studentId, sj.subject_code AS subjectCode, sj.credits AS credits, g.letter_grade AS letter
           FROM student_classes c JOIN students s ON s.class_id = c.id AND s.deleted_at IS NULL
           LEFT JOIN enrollments e ON e.student_id = s.id AND e.status <> 'dropped'
           LEFT JOIN grades g ON g.enrollment_id = e.id
           LEFT JOIN class_sections cs ON cs.id = e.section_id
           LEFT JOIN subjects sj ON sj.id = cs.subject_id
           WHERE c.id IN (${marks(sc.advisorClassIds)})`, sc.advisorClassIds);
        const gpaOf = LETTER_GPA as Record<string, number>;
        const perClass = new Map<string, { code: string; students: Map<string, { letter: string; code: string; credits: number }[]> }>();
        rows.forEach((r: any) => {
          const cl = perClass.get(String(r.classId)) ?? { code: r.classCode, students: new Map() };
          const list = cl.students.get(String(r.studentId)) ?? [];
          if (r.letter && r.subjectCode) list.push({ letter: r.letter, code: r.subjectCode, credits: Number(r.credits) });
          cl.students.set(String(r.studentId), list);
          perClass.set(String(r.classId), cl);
        });
        perClass.forEach((cl, classId) => {
          let warned = 0;
          cl.students.forEach((graded) => {
            const credits = graded.reduce((a, x) => a + x.credits, 0);
            const gpa = credits ? graded.reduce((a, x) => a + x.credits * (gpaOf[x.letter] ?? 0), 0) / credits : null;
            const passed = new Set(graded.filter((x) => x.letter !== 'F').map((x) => x.code));
            const failed = graded.some((x) => x.letter === 'F' && !passed.has(x.code));
            if ((gpa !== null && gpa < 2) || failed) warned += 1;
          });
          if (warned > 0) {
            items.push({ id: `adv-${classId}`, type: 'warn', href: 'student-classes.html',
              title: `Lớp CVHT ${cl.code}: ${warned} sinh viên cần lưu ý`, text: 'GPA thấp hoặc còn nợ môn. Xem điểm tổng hợp ở trang Lớp học.' });
          }
        });
      });
    }

    // Cảnh báo (đỏ) lên trước, giữ nguyên thứ tự trong cùng loại
    const rank = (n: PortalNotice) => (n.type === 'warn' ? 0 : 1);
    return { items: items.map((n, i) => ({ n, i })).sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i).map((x) => x.n).slice(0, 30) };
  }

  async overview(user: any) {
    if (user?.role === 'student') throw new ForbiddenException('Chức năng dành cho giảng viên');
    const sc = await this.scope.of(user);
    const [term] = await this.ds.query(`SELECT id, term_code AS code FROM terms ORDER BY is_current DESC, term_code DESC LIMIT 1`);
    const out: any = {
      lecturer: null,
      term: term ? { code: term.code, label: termLabel(term.code) } : null,
      stats: { advisorClasses: 0, advisorStudents: 0, sections: 0, sectionStudents: 0 },
      advisorClasses: [], sections: [], substitutions: [],
    };
    if (!sc.employeeId) return out; // admin / staff hoặc tài khoản chưa gắn với giảng viên

    const [emp] = await this.ds.query(`SELECT employee_code AS code, full_name AS name, email FROM employees WHERE id = ?`, [sc.employeeId]);
    out.lecturer = emp ?? null;

    if (sc.advisorClassIds.length) {
      const rows = await this.ds.query(
        `SELECT c.id, c.class_code AS code, c.class_name AS name, c.major_name AS major, c.academic_year AS academicYear, COUNT(s.id) AS studentCount
         FROM student_classes c LEFT JOIN students s ON s.class_id = c.id AND s.deleted_at IS NULL
         WHERE c.id IN (${marks(sc.advisorClassIds)}) GROUP BY c.id, c.class_code, c.class_name, c.major_name, c.academic_year ORDER BY c.class_code`,
        sc.advisorClassIds);
      out.advisorClasses = rows.map((r: any) => ({ ...r, id: Number(r.id), studentCount: Number(r.studentCount) }));
    }
    if (sc.sectionIds.length && term) {
      const rows = await this.ds.query(
        `SELECT cs.id, cs.section_code AS code, sj.subject_name AS subjectName, cs.room, cs.day_of_week AS d, cs.start_period AS a, cs.end_period AS b,
                (SELECT COUNT(*) FROM enrollments e WHERE e.section_id = cs.id AND e.status <> 'dropped') AS studentCount
         FROM class_sections cs JOIN subjects sj ON sj.id = cs.subject_id
         WHERE cs.id IN (${marks(sc.sectionIds)}) AND cs.term_id = ? ORDER BY cs.section_code`,
        [...sc.sectionIds, term.id]);
      out.sections = rows.map((r: any) => ({
        id: Number(r.id), code: r.code, subjectName: r.subjectName, room: r.room,
        schedule: scheduleOf(r.d, r.a, r.b), studentCount: Number(r.studentCount),
      }));
    }
    try {
      out.substitutions = await this.ds.query(
        `SELECT DATE_FORMAT(t.teaching_date, '%Y-%m-%d') AS date, cs.section_code AS sectionCode, sj.subject_name AS subjectName, t.status
         FROM substitute_teachings t JOIN class_sections cs ON cs.id = t.section_id JOIN subjects sj ON sj.id = cs.subject_id
         WHERE t.substitute_employee_id = ? AND t.teaching_date >= CURDATE() ORDER BY t.teaching_date LIMIT 5`, [sc.employeeId]);
    } catch { /* bảng substitute_teachings chưa được tạo */ }

    out.stats = {
      advisorClasses: out.advisorClasses.length,
      advisorStudents: out.advisorClasses.reduce((a: number, c: any) => a + c.studentCount, 0),
      sections: out.sections.length,
      sectionStudents: out.sections.reduce((a: number, c: any) => a + c.studentCount, 0),
    };
    return out;
  }
}
