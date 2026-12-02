import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** terms.term_code '2026-1' → 'Học kỳ 1 • 2026-2027' */
const termLabel = (code: string) => { const [y, n] = code.split('-'); return `Học kỳ ${n} • ${y}-${Number(y) + 1}`; };
const num = (x: any): number | null => (x === null || x === undefined ? null : Number(x));

/**
 * Học kỳ + giảng viên phụ trách của từng môn (lưu ở courses.term_id, courses.lecturer_id).
 *
 * Các trang của giảng viên (Điểm danh, Nhập điểm, Cổng giảng viên) lại làm việc trên LỚP HỌC PHẦN (class_sections),
 * nên mỗi lần phân công ở đây đều được đồng bộ sang class_sections (lớp học phần của môn trong học kỳ, gán đúng giảng viên).
 * Môn chưa có "học phần" tương ứng trong bảng subjects thì tạo luôn một học phần liên kết với môn đó.
 */
@Injectable()
export class CourseTeachingsService implements OnApplicationBootstrap {
  private readonly log = new Logger(CourseTeachingsService.name);

  constructor(private readonly ds: DataSource) {}

  /** Khi khởi động: bổ sung lớp học phần cho các phân công của học kỳ hiện tại mà chưa có lớp (chạy lặp lại vẫn an toàn). */
  async onApplicationBootstrap() {
    try {
      const n = await this.syncCurrentTerm();
      if (n) this.log.log(`Đã tạo/gán ${n} lớp học phần từ phân công giảng dạy của học kỳ hiện tại`);
    } catch (e: any) {
      this.log.warn(`Không đồng bộ được lớp học phần từ phân công giảng dạy: ${e?.message ?? e}`);
    }
  }

  async list() {
    const rows = await this.ds.query(
      `SELECT c.id AS courseId, c.term_id AS termId, t.term_code AS termCode,
              c.lecturer_id AS lecturerId, e.employee_code AS lecturerCode, e.full_name AS lecturerName
       FROM courses c LEFT JOIN terms t ON t.id = c.term_id LEFT JOIN employees e ON e.id = c.lecturer_id`);
    return rows.map((r: any) => ({
      courseId: Number(r.courseId), termId: r.termId === null ? null : Number(r.termId),
      termLabel: r.termCode ? termLabel(r.termCode) : null,
      lecturerId: r.lecturerId === null ? null : Number(r.lecturerId), lecturerCode: r.lecturerCode, lecturerName: r.lecturerName,
    }));
  }

  async options() {
    const terms = await this.ds.query(`SELECT id, term_code AS code FROM terms ORDER BY term_code DESC`);
    const employees = await this.ds.query(`SELECT id, employee_code AS code, full_name AS name FROM employees WHERE is_active = 1 ORDER BY employee_code`);
    return { terms: terms.map((t: any) => ({ id: Number(t.id), label: termLabel(t.code) })), employees };
  }

  async update(courseId: number, b: any) {
    const [c] = await this.ds.query(`SELECT id, status, term_id AS termId, lecturer_id AS lecturerId FROM courses WHERE id = ?`, [courseId]);
    if (!c) throw new NotFoundException('Không tìm thấy môn học');
    const termId = b?.termId ? Number(b.termId) : null;
    const lecturerId = b?.lecturerId ? Number(b.lecturerId) : null;
    if (termId) { const [t] = await this.ds.query(`SELECT id FROM terms WHERE id = ?`, [termId]); if (!t) throw new BadRequestException('Học kỳ không tồn tại'); }
    if (lecturerId) { const [e] = await this.ds.query(`SELECT id FROM employees WHERE id = ?`, [lecturerId]); if (!e) throw new BadRequestException('Giảng viên không tồn tại'); }
    await this.ds.query(`UPDATE courses SET term_id = ?, lecturer_id = ? WHERE id = ?`, [termId, lecturerId, courseId]);

    // Đồng bộ sang lớp học phần để giảng viên thấy lớp ở trang Điểm danh / Nhập điểm
    let sectionsChanged = 0;
    let warning: string | undefined;
    try {
      sectionsChanged = await this.syncSections(courseId, num(c.termId), num(c.lecturerId), termId, lecturerId, c.status === 'active');
    } catch (e: any) {
      warning = 'Đã lưu phân công nhưng chưa đồng bộ được lớp học phần';
      this.log.warn(`Đồng bộ lớp học phần của môn ${courseId} lỗi: ${e?.message ?? e}`);
    }
    return { courseId, termId, lecturerId, sectionsChanged, ...(warning ? { warning } : {}) };
  }

  /** Đồng bộ lại mọi phân công của học kỳ hiện tại (gọi tay qua POST /course-teachings/sync). */
  async syncCurrentTerm(): Promise<number> {
    const rows = await this.ds.query(
      `SELECT c.id, c.term_id AS termId, c.lecturer_id AS lecturerId
       FROM courses c JOIN terms t ON t.id = c.term_id
       WHERE t.is_current = 1 AND c.lecturer_id IS NOT NULL AND c.status = 'active'`);
    let n = 0;
    for (const r of rows) n += await this.syncSections(Number(r.id), null, null, Number(r.termId), Number(r.lecturerId), true);
    return n;
  }

  /**
   * Làm cho class_sections khớp với phân công (môn, học kỳ, giảng viên):
   *  1. Phân công cũ không còn đúng (đổi học kỳ hoặc bỏ giảng viên): xóa mềm lớp cũ nếu còn trống (chưa có đăng ký, chưa điểm danh).
   *  2. Phân công mới: nếu đã có lớp của giảng viên đó thì giữ; nếu có lớp chưa gán giảng viên (hoặc của giảng viên cũ
   *     trong cùng học kỳ) thì gán lại; nếu không có thì tạo lớp mới.
   * Trả về số lớp được tạo / gán / gỡ.
   */
  private async syncSections(
    courseId: number, oldTermId: number | null, oldLecturerId: number | null,
    termId: number | null, lecturerId: number | null, canCreate: boolean,
  ): Promise<number> {
    let changed = 0;
    let subjects: { id: number; code: string }[] = (await this.ds.query(
      `SELECT id, subject_code AS code FROM subjects WHERE course_id = ? AND deleted_at IS NULL`, [courseId]))
      .map((s: any) => ({ id: Number(s.id), code: s.code }));

    if (oldTermId && oldLecturerId && (oldTermId !== termId || !lecturerId)) {
      for (const s of subjects) {
        const res = await this.ds.query(
          `UPDATE class_sections cs SET cs.deleted_at = NOW()
           WHERE cs.subject_id = ? AND cs.term_id = ? AND cs.employee_id = ? AND cs.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.section_id = cs.id)
             AND NOT EXISTS (SELECT 1 FROM attendance_sessions x WHERE x.section_id = cs.id)`,
          [s.id, oldTermId, oldLecturerId]);
        changed += Number(res?.affectedRows ?? 0);
      }
    }

    if (!termId || !lecturerId || !canCreate) return changed;
    if (!subjects.length) {
      const s = await this.createSubject(courseId);
      if (!s) return changed;
      subjects = [s];
    }
    for (const s of subjects) {
      const secs = await this.ds.query(
        `SELECT id, employee_id AS employeeId FROM class_sections WHERE subject_id = ? AND term_id = ? AND deleted_at IS NULL ORDER BY id`,
        [s.id, termId]);
      if (secs.some((x: any) => Number(x.employeeId) === lecturerId)) continue; // đã có lớp của giảng viên này
      const adopt = secs.find((x: any) =>
        x.employeeId === null || (oldTermId === termId && oldLecturerId !== null && Number(x.employeeId) === oldLecturerId));
      if (adopt) {
        await this.ds.query(`UPDATE class_sections SET employee_id = ? WHERE id = ?`, [lecturerId, adopt.id]);
      } else {
        await this.createSection(s, termId, lecturerId, secs.length);
      }
      changed += 1;
    }
    return changed;
  }

  /** Mã lớp: <mã học phần>-<2 số năm><học kỳ>-<số thứ tự>, ví dụ INT102-261-01 (khớp kiểu mã đang dùng, không trùng mã đã có) */
  private async createSection(s: { id: number; code: string }, termId: number, lecturerId: number, existing: number) {
    const [t] = await this.ds.query(`SELECT term_code AS code FROM terms WHERE id = ?`, [termId]);
    const [y, n] = String(t.code).split('-');
    const tag = `${String(y).slice(2)}${n}`;
    let i = existing + 1;
    let code = '';
    for (;;) {
      code = `${s.code}-${tag}-${String(i).padStart(2, '0')}`;
      const [dup] = await this.ds.query(`SELECT id FROM class_sections WHERE section_code = ?`, [code]);
      if (!dup) break;
      i += 1;
    }
    await this.ds.query(
      `INSERT INTO class_sections (section_code, subject_id, term_id, employee_id, is_active) VALUES (?, ?, ?, ?, 1)`,
      [code, s.id, termId, lecturerId]);
  }

  /** Môn chưa có "học phần" (subjects) liên kết: tạo mới từ thông tin môn, hoặc nối học phần trùng mã nhưng chưa liên kết. */
  private async createSubject(courseId: number): Promise<{ id: number; code: string } | null> {
    const [c] = await this.ds.query(`SELECT course_code AS code, name, credits FROM courses WHERE id = ?`, [courseId]);
    if (!c) return null;
    try {
      const res = await this.ds.query(
        `INSERT INTO subjects (subject_code, subject_name, credits, is_active, course_id) VALUES (?, ?, ?, 1, ?)`,
        [c.code, String(c.name).slice(0, 150), c.credits, courseId]);
      return { id: Number(res.insertId), code: c.code };
    } catch (e: any) {
      if (e?.errno !== 1062) throw e;
      const [ex] = await this.ds.query(`SELECT id, course_id AS courseId FROM subjects WHERE subject_code = ? AND deleted_at IS NULL`, [c.code]);
      if (ex && ex.courseId === null) {
        await this.ds.query(`UPDATE subjects SET course_id = ? WHERE id = ?`, [courseId, ex.id]);
        return { id: Number(ex.id), code: c.code };
      }
      return null;
    }
  }
}