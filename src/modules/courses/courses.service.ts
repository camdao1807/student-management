import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { QueryCourseDto } from './dto/query-course.dto';
import { PrerequisiteDto } from './dto/prerequisite.dto';

const SELECT_SQL = `
  SELECT c.id, c.course_code AS code, c.name, c.description, c.department, c.category,
         c.theory_credits AS theoryCredits, c.practice_credits AS practiceCredits, c.credits,
         c.is_required AS isRequired, c.w_attendance AS wAttendance, c.w_assignment AS wAssignment,
         c.w_midterm AS wMidterm, c.w_final AS wFinal, c.syllabus_approved AS syllabusApproved, c.status,
         (SELECT COUNT(*) FROM course_prerequisites p WHERE p.course_id = c.id) AS prerequisiteCount
  FROM courses c`;

@Injectable()
export class CoursesService {
  constructor(private readonly ds: DataSource) {}

  private fix(r: any) {
    return { ...r, isRequired: !!r.isRequired, syllabusApproved: !!r.syllabusApproved, prerequisiteCount: Number(r.prerequisiteCount) };
  }

  async options() {
    const rows = await this.ds.query(`SELECT DISTINCT department FROM courses ORDER BY department`);
    const courses = await this.ds.query(`SELECT id, course_code AS code, name FROM courses WHERE status = 'active' ORDER BY course_code`);
    return { departments: rows.map((r: any) => r.department), courses };
  }

  async stats() {
    const [r] = await this.ds.query(
      `SELECT COUNT(*) AS total, SUM(status = 'active') AS active, SUM(syllabus_approved = 1) AS approved,
              (SELECT COUNT(DISTINCT course_id) FROM course_prerequisites) AS withPrereq FROM courses`);
    return { total: Number(r.total), active: Number(r.active ?? 0), approved: Number(r.approved ?? 0), withPrereq: Number(r.withPrereq ?? 0) };
  }

  async findAll(q: QueryCourseDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 10;
    const where = ['1=1'];
    const params: any[] = [];
    if (q.search) {
      const k = `%${q.search}%`;
      where.push('(c.course_code LIKE ? OR c.name LIKE ? OR c.department LIKE ?)');
      params.push(k, k, k);
    }
    if (q.department) { where.push('c.department = ?'); params.push(q.department); }
    if (q.category) { where.push('c.category = ?'); params.push(q.category); }
    if (q.status) { where.push('c.status = ?'); params.push(q.status); }
    if (q.credits) { where.push('c.credits = ?'); params.push(q.credits); }
    const w = ' WHERE ' + where.join(' AND ');
    const [{ total }] = await this.ds.query(`SELECT COUNT(*) AS total FROM courses c ${w}`, params);
    const items = await this.ds.query(`${SELECT_SQL} ${w} ORDER BY c.course_code LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    return { items: items.map((r: any) => this.fix(r)), total: Number(total), page, limit };
  }

  async findOne(id: number) {
    const [row] = await this.ds.query(`${SELECT_SQL} WHERE c.id = ?`, [id]);
    if (!row) throw new NotFoundException('Không tìm thấy môn học');
    const prerequisites = await this.ds.query(
      `SELECT p.id, p.prerequisite_id AS courseId, pc.course_code AS code, pc.name, p.type
       FROM course_prerequisites p JOIN courses pc ON pc.id = p.prerequisite_id
       WHERE p.course_id = ? ORDER BY p.type, pc.course_code`, [id]);
    return { ...this.fix(row), prerequisites };
  }

  async create(dto: CreateCourseDto) {
    const v = this.validate({ wAttendance: 10, wAssignment: 20, wMidterm: 20, wFinal: 50, isRequired: true, syllabusApproved: false, status: 'active', ...this.defined(dto) });
    await this.assertCodeFree(v.code);
    try {
      const res = await this.ds.query(
        `INSERT INTO courses (course_code, name, description, department, category, theory_credits, practice_credits, credits,
           is_required, w_attendance, w_assignment, w_midterm, w_final, syllabus_approved, status)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [v.code, v.name, v.description ?? null, v.department, v.category, v.theoryCredits, v.practiceCredits, v.credits,
         +v.isRequired, v.wAttendance, v.wAssignment, v.wMidterm, v.wFinal, +v.syllabusApproved, v.status]);
      return this.findOne(res.insertId);
    } catch (e) { this.rethrow(e); }
  }

  async update(id: number, dto: UpdateCourseDto) {
    const cur: any = await this.findOne(id);
    const v = this.validate({ ...cur, ...this.defined(dto) });
    if (v.code !== cur.code) await this.assertCodeFree(v.code, id);
    try {
      await this.ds.query(
        `UPDATE courses SET course_code=?, name=?, description=?, department=?, category=?, theory_credits=?, practice_credits=?, credits=?,
           is_required=?, w_attendance=?, w_assignment=?, w_midterm=?, w_final=?, syllabus_approved=?, status=? WHERE id=?`,
        [v.code, v.name, v.description ?? null, v.department, v.category, v.theoryCredits, v.practiceCredits, v.credits,
         +v.isRequired, v.wAttendance, v.wAssignment, v.wMidterm, v.wFinal, +v.syllabusApproved, v.status, id]);
      return this.findOne(id);
    } catch (e) { this.rethrow(e); }
  }

  async addPrerequisite(id: number, dto: PrerequisiteDto) {
    await this.findOne(id);
    if (dto.prerequisiteId === id) throw new BadRequestException('Môn học không thể là điều kiện của chính nó');
    const [pre] = await this.ds.query(`SELECT id FROM courses WHERE id = ?`, [dto.prerequisiteId]);
    if (!pre) throw new BadRequestException('Môn điều kiện không tồn tại');
    const [dup] = await this.ds.query(`SELECT id FROM course_prerequisites WHERE course_id = ? AND prerequisite_id = ?`, [id, dto.prerequisiteId]);
    if (dup) throw new ConflictException('Điều kiện này đã tồn tại');
    // Chặn vòng lặp: môn điều kiện không được (gián tiếp) yêu cầu lại chính môn này
    const [cycle] = await this.ds.query(
      `WITH RECURSIVE anc(id) AS (
         SELECT prerequisite_id FROM course_prerequisites WHERE course_id = ?
         UNION SELECT p.prerequisite_id FROM course_prerequisites p JOIN anc ON p.course_id = anc.id)
       SELECT 1 AS x FROM anc WHERE id = ? LIMIT 1`, [dto.prerequisiteId, id]);
    if (cycle) throw new ConflictException('Tạo vòng lặp điều kiện: môn kia đã yêu cầu môn này (trực tiếp hoặc gián tiếp)');
    await this.ds.query(`INSERT INTO course_prerequisites (course_id, prerequisite_id, type) VALUES (?, ?, ?)`, [id, dto.prerequisiteId, dto.type]);
    return this.findOne(id);
  }

  async removePrerequisite(id: number, preId: number) {
    await this.ds.query(`DELETE FROM course_prerequisites WHERE id = ? AND course_id = ?`, [preId, id]);
    return this.findOne(id);
  }

  // ===================== Lớp học phần & sinh viên của môn =====================

  private termLabel(code?: string) {
    if (!code) return '';
    const [y, n] = code.split('-');
    return `HK${n} • ${y}-${Number(y) + 1}`;
  }

  /** Các lớp học phần của môn + sĩ số */
  async sections(id: number) {
    await this.findOne(id);
    const rows = await this.ds.query(
      `SELECT cs.id, cs.section_code AS code, cs.max_students AS maxStudents, t.term_code AS termCode,
              e.full_name AS lecturerName,
              (SELECT COUNT(*) FROM enrollments en WHERE en.section_id = cs.id AND en.status = 'enrolled') AS enrolled
       FROM class_sections cs
       JOIN subjects s ON s.id = cs.subject_id
       LEFT JOIN terms t ON t.id = cs.term_id
       LEFT JOIN employees e ON e.id = cs.employee_id
       WHERE s.course_id = ? AND s.deleted_at IS NULL AND cs.deleted_at IS NULL
       ORDER BY cs.term_id DESC, cs.section_code`, [id]);
    return rows.map((r: any) => ({
      id: Number(r.id), code: r.code, maxStudents: Number(r.maxStudents), enrolled: Number(r.enrolled),
      termLabel: this.termLabel(r.termCode), lecturerName: r.lecturerName,
    }));
  }

  /** Sinh viên đang đăng ký các lớp học phần của môn */
  async students(id: number) {
    await this.findOne(id);
    const rows = await this.ds.query(
      `SELECT en.id AS enrollmentId, st.student_code AS code, st.full_name AS name, sc.class_name AS className,
              cs.section_code AS sectionCode, g.total_score AS totalScore, g.is_passed AS isPassed
       FROM enrollments en
       JOIN class_sections cs ON cs.id = en.section_id AND cs.deleted_at IS NULL
       JOIN subjects s ON s.id = cs.subject_id
       JOIN students st ON st.id = en.student_id AND st.deleted_at IS NULL
       LEFT JOIN student_classes sc ON sc.id = st.class_id
       LEFT JOIN grades g ON g.enrollment_id = en.id
       WHERE s.course_id = ? AND en.status = 'enrolled'
       ORDER BY cs.section_code, st.student_code`, [id]);
    return rows.map((r: any) => ({
      id: Number(r.enrollmentId), code: r.code, name: r.name, className: r.className, sectionCode: r.sectionCode,
      totalScore: r.totalScore === null ? null : Number(r.totalScore),
      isPassed: r.isPassed === null || r.isPassed === undefined ? null : !!r.isPassed,
    }));
  }

  /** Thêm sinh viên vào lớp học phần của môn: kiểm tra sĩ số, trùng đăng ký, điều kiện tiên quyết / học trước */
  async addStudent(id: number, b: any) {
    await this.findOne(id);
    const code = String(b?.studentCode ?? '').trim();
    const sectionId = Number(b?.sectionId);
    if (!code) throw new BadRequestException('Vui lòng nhập mã sinh viên');
    if (!sectionId) throw new BadRequestException('Môn này chưa có lớp học phần. Hãy phân công học kỳ và giảng viên trước');

    const [st] = await this.ds.query(`SELECT id, full_name AS name FROM students WHERE student_code = ? AND deleted_at IS NULL`, [code]);
    if (!st) throw new NotFoundException(`Không tìm thấy sinh viên có mã ${code}`);

    const [sec] = await this.ds.query(
      `SELECT cs.id, cs.section_code AS code, cs.max_students AS maxStudents, cs.term_id AS termId
       FROM class_sections cs JOIN subjects s ON s.id = cs.subject_id
       WHERE cs.id = ? AND s.course_id = ? AND cs.deleted_at IS NULL`, [sectionId, id]);
    if (!sec) throw new BadRequestException('Lớp học phần không thuộc môn này');

    // Sĩ số
    const [{ n }] = await this.ds.query(`SELECT COUNT(*) AS n FROM enrollments WHERE section_id = ? AND status = 'enrolled'`, [sectionId]);
    if (Number(n) >= Number(sec.maxStudents)) throw new ConflictException(`Lớp ${sec.code} đã đủ ${sec.maxStudents} sinh viên`);

    // Đã đăng ký môn này trong cùng học kỳ?
    const [dup] = await this.ds.query(
      `SELECT en.id FROM enrollments en JOIN class_sections cs ON cs.id = en.section_id JOIN subjects s ON s.id = cs.subject_id
       WHERE en.student_id = ? AND s.course_id = ? AND cs.term_id = ? AND en.status = 'enrolled' AND cs.deleted_at IS NULL`,
      [st.id, id, sec.termId]);
    if (dup) throw new ConflictException(`${st.name} đã đăng ký môn này trong học kỳ này`);

    // Điều kiện ràng buộc
    const pres = await this.ds.query(
      `SELECT p.prerequisite_id AS courseId, p.type, pc.course_code AS code, pc.name
       FROM course_prerequisites p JOIN courses pc ON pc.id = p.prerequisite_id WHERE p.course_id = ?`, [id]);
    const missing: string[] = [];
    for (const p of pres) {
      const passedOnly = p.type === 'prerequisite';
      const [ok] = await this.ds.query(
        `SELECT en.id FROM enrollments en
         JOIN class_sections cs ON cs.id = en.section_id JOIN subjects s ON s.id = cs.subject_id
         LEFT JOIN grades g ON g.enrollment_id = en.id
         WHERE en.student_id = ? AND s.course_id = ? AND en.status = 'enrolled'
           ${passedOnly ? 'AND g.is_passed = 1' : ''} LIMIT 1`, [st.id, p.courseId]);
      if (!ok) missing.push(`${p.code} - ${p.name} (${passedOnly ? 'cần ĐẠT' : 'cần ĐÃ HỌC'})`);
    }
    if (missing.length) throw new BadRequestException(`${st.name} chưa đủ điều kiện: ${missing.join('; ')}`);

    // Đăng ký lại nếu trước đó đã hủy
    const [old] = await this.ds.query(`SELECT id FROM enrollments WHERE student_id = ? AND section_id = ?`, [st.id, sectionId]);
    if (old) await this.ds.query(`UPDATE enrollments SET status = 'enrolled' WHERE id = ?`, [old.id]);
    else await this.ds.query(`INSERT INTO enrollments (student_id, section_id, status) VALUES (?, ?, 'enrolled')`, [st.id, sectionId]);
    return { ok: true };
  }

  /** Gỡ = chuyển đăng ký sang 'dropped' để giữ lịch sử điểm danh / điểm */
  async removeStudent(id: number, enrollmentId: number) {
    const [en] = await this.ds.query(
      `SELECT en.id FROM enrollments en JOIN class_sections cs ON cs.id = en.section_id JOIN subjects s ON s.id = cs.subject_id
       WHERE en.id = ? AND s.course_id = ?`, [enrollmentId, id]);
    if (!en) throw new NotFoundException('Không tìm thấy đăng ký');
    await this.ds.query(`UPDATE enrollments SET status = 'dropped' WHERE id = ?`, [enrollmentId]);
    return { ok: true };
  }

  // ===================== Helpers =====================

  private defined(o: object) {
    return Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));
  }

  private validate(v: any) {
    const credits = Number(v.theoryCredits) + Number(v.practiceCredits);
    if (credits < 1) throw new BadRequestException('Số tín chỉ phải lớn hơn 0');
    const sum = v.wAttendance + v.wAssignment + v.wMidterm + v.wFinal;
    if (sum !== 100) throw new BadRequestException(`Tổng trọng số điểm phải bằng 100 (hiện là ${sum})`);
    return { ...v, credits };
  }

  private async assertCodeFree(code: string, exceptId = 0) {
    const [d] = await this.ds.query(`SELECT id FROM courses WHERE course_code = ? AND id <> ?`, [code, exceptId]);
    if (d) throw new ConflictException(`Mã học phần ${code} đã tồn tại`);
  }

  private rethrow(e: any): never {
    if (e?.errno === 1062) throw new ConflictException('Mã học phần đã tồn tại');
    throw e;
  }
}
