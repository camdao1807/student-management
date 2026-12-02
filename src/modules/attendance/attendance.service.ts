import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Attendance, AttendanceStatus } from '../../entities/attendance.entity';
import { AttendanceSession, SessionStatus } from '../../entities/attendance-session.entity';
import { ClassSection } from '../../entities/class-section.entity';
import { Enrollment, EnrollmentStatus } from '../../entities/enrollment.entity';
import { Student } from '../../entities/student.entity';
import { CreateSessionDto, SaveAttendanceDto } from './attendance.dto';
import { CurrentScopeService } from '../scope/current-scope.service';
import { syncAttendanceScores } from '../grades/attendance-score';

/** Số buổi tối đa của một lớp học phần (tương ứng 15 buổi trên giao diện) */
export const TOTAL_SESSIONS = 15;

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dateStr = (v: unknown) => String(v).slice(0, 10);
/** Đọc field đầu tiên có giá trị (Subject có thể đặt tên field khác nhau) */
const field = (o: unknown, ...keys: string[]): string | null => {
  const r = o as Record<string, unknown> | null | undefined;
  for (const k of keys) {
    const v = r?.[k];
    if (v !== null && v !== undefined && v !== '') return String(v);
  }
  return null;
};
const scheduleOf = (s: ClassSection) => {
  if (!s.dayOfWeek) return null;
  const day = s.dayOfWeek === 8 ? 'Chủ nhật' : `Thứ ${s.dayOfWeek}`;
  return s.startPeriod && s.endPeriod ? `${day}, tiết ${s.startPeriod}-${s.endPeriod}` : day;
};

/**
 * Trạng thái học tập HIỆN TẠI của sinh viên: studying | reserved | dropped | graduated | null (chưa có bản ghi).
 * Lấy từ lịch sử `student.statuses`: ưu tiên bản ghi isCurrent=true (nếu entity có cột này),
 * nếu không thì bản ghi mới nhất theo ngày hiệu lực / ngày tạo, cuối cùng theo id lớn nhất.
 */
const currentStudyStatus = (student: Student): string | null => {
  const list = (student.statuses ?? []) as unknown[];
  if (!list.length) return null;
  const flagged = list.find((x) => (x as Record<string, unknown>).isCurrent === true);
  if (flagged) return field(flagged, 'status');
  const timeOf = (o: unknown) => {
    const t = new Date(field(o, 'effectiveDate', 'effective_date', 'changedAt', 'startDate', 'createdAt', 'updatedAt') ?? '').getTime();
    return Number.isNaN(t) ? 0 : t;
  };
  const sorted = [...list].sort(
    (a, b) => timeOf(b) - timeOf(a) || Number(field(b, 'id') ?? 0) - Number(field(a, 'id') ?? 0),
  );
  return field(sorted[0], 'status');
};
/** Chỉ sinh viên "Đang học" (hoặc chưa có trạng thái) mới phải điểm danh */
const isEligible = (student: Student) => {
  const st = currentStudyStatus(student);
  return st === null || st === 'studying';
};

@Injectable()
export class AttendanceService {
  constructor(
    @InjectRepository(Attendance) private readonly attRepo: Repository<Attendance>,
    @InjectRepository(AttendanceSession) private readonly sessionRepo: Repository<AttendanceSession>,
    @InjectRepository(Enrollment) private readonly enrollRepo: Repository<Enrollment>,
    @InjectRepository(ClassSection) private readonly sectionRepo: Repository<ClassSection>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly cur: CurrentScopeService,
  ) {}

  /** Giảng viên chỉ điểm danh lớp học phần mình dạy, hoặc lớp được phân công dạy thay trong ngày hôm nay. */
  private async assertSection(sectionId: string | number) {
    const info = await this.cur.info();
    if (!info.all && !info.attendanceSectionIds.includes(Number(sectionId)))
      throw new ForbiddenException('Bạn chỉ được điểm danh lớp học phần mình phụ trách hoặc được phân công dạy thay');
  }

  // ---------- helpers ----------
  /** Sinh viên ghi danh lớp học phần (bỏ đăng ký đã hủy và sinh viên đã xóa mềm), kèm lịch sử trạng thái học tập */
  private enrollmentsOf(sectionId: string) {
    return this.enrollRepo
      .createQueryBuilder('e')
      .innerJoinAndSelect('e.student', 's')
      .leftJoinAndSelect('s.studentClass', 'c')
      .leftJoinAndSelect('s.statuses', 'st')
      .where('e.sectionId = :sectionId', { sectionId })
      .andWhere('e.status = :enr', { enr: EnrollmentStatus.ENROLLED })
      .andWhere('s.deletedAt IS NULL')
      .orderBy('s.studentCode', 'ASC')
      .getMany();
  }

  private attendanceOf(sectionId: string) {
    return this.attRepo
      .createQueryBuilder('a')
      .innerJoin('a.enrollment', 'e')
      .where('e.sectionId = :sectionId', { sectionId })
      .getMany();
  }

  private async findSession(id: string) {
    if (!/^\d+$/.test(id)) throw new BadRequestException('Buổi học này chưa được mở');
    const s = await this.sessionRepo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Không tìm thấy buổi học');
    return s;
  }

  private toRecord(e: Enrollment, absentBefore: number, status: AttendanceStatus | null) {
    const st = currentStudyStatus(e.student);
    return {
      studentId: String(e.student.id),
      studentCode: e.student.studentCode,
      fullName: e.student.fullName,
      email: e.student.email,
      classCode: e.student.studentClass?.classCode ?? null,
      studentStatus: st ?? 'no_status', // studying | reserved | dropped | graduated | no_status
      eligible: isEligible(e.student), // false => không phải điểm danh, không tính vào sĩ số / khóa sổ
      status,
      absentBefore,
    };
  }

  async listStudents(sectionId: string) {
    await this.assertSection(sectionId);
    const [enrolls, rows] = await Promise.all([this.enrollmentsOf(sectionId), this.attendanceOf(sectionId)]);
    const absent = new Map<string, number>();
    rows.forEach((r) => {
      if (r.status === AttendanceStatus.ABSENT) {
        const k = String(r.enrollmentId);
        absent.set(k, (absent.get(k) ?? 0) + 1);
      }
    });
    return enrolls.map((e) => this.toRecord(e, absent.get(String(e.id)) ?? 0, null));
  }

  // ---------- Lớp học phần ----------
  async listSections() {
    const allSections = await this.sectionRepo.find({
      where: { isActive: true },
      relations: { subject: true, employee: true },
      order: { sectionCode: 'ASC' },
    });
    const info = await this.cur.info();
    const sections = info.all ? allSections : allSections.filter((c) => info.attendanceSectionIds.includes(Number(c.id)));

    // Lấy môn chính thức từ bảng courses (trang quản lý môn học dùng bảng này)
    const courseIds = [...new Set(sections.map((c) => c.subject?.courseId).filter((x): x is string => !!x))];
    const courses: { id: string; code: string; name: string; status: string }[] = courseIds.length
      ? await this.ds.query(
          `SELECT id, course_code AS code, name, status FROM courses WHERE id IN (${courseIds.map(() => '?').join(',')})`,
          courseIds,
        )
      : [];
    const courseMap = new Map(courses.map((c) => [String(c.id), c]));

    // Môn đã ánh xạ: theo status của courses. Môn chưa ánh xạ: theo is_active của subjects.
    const visible = sections.filter((c) => {
      const course = c.subject?.courseId ? courseMap.get(String(c.subject.courseId)) : null;
      return course ? course.status === 'active' : c.subject?.isActive !== false;
    });

    // Sĩ số = chỉ sinh viên ĐANG HỌC; sinh viên thôi học / bảo lưu / tốt nghiệp đếm riêng
    const enrolled = await this.enrollRepo
      .createQueryBuilder('e')
      .innerJoinAndSelect('e.student', 's')
      .leftJoinAndSelect('s.statuses', 'st')
      .where('e.status = :enr', { enr: EnrollmentStatus.ENROLLED })
      .andWhere('s.deletedAt IS NULL')
      .getMany();
    const countMap = new Map<string, { active: number; inactive: number }>();
    enrolled.forEach((e) => {
      const k = String(e.sectionId);
      const v = countMap.get(k) ?? { active: 0, inactive: 0 };
      if (isEligible(e.student)) v.active += 1;
      else v.inactive += 1;
      countMap.set(k, v);
    });

    return visible.map((c) => {
      const course = c.subject?.courseId ? courseMap.get(String(c.subject.courseId)) : null;
      const subjectCode = course?.code ?? field(c.subject, 'subjectCode');
      const subjectName = course?.name ?? field(c.subject, 'subjectName', 'name', 'title');
      const cnt = countMap.get(String(c.id));
      return {
        id: String(c.id),
        code: c.sectionCode,
        subjectCode,
        subjectName,
        name: subjectCode && subjectName ? `${subjectCode} - ${subjectName}` : subjectName ?? c.sectionCode,
        lecturerName: c.employee?.fullName ?? null,
        room: c.room,
        schedule: scheduleOf(c),
        studentCount: cnt?.active ?? 0,
        inactiveCount: cnt?.inactive ?? 0,
        totalSessions: TOTAL_SESSIONS,
      };
    });
  }

  // ---------- Danh sách buổi ----------
  async listSessions(sectionId: string) {
    await this.assertSection(sectionId);
    const [sessions, rows] = await Promise.all([
      this.sessionRepo.find({ where: { sectionId }, order: { number: 'ASC' } }),
      this.attendanceOf(sectionId),
    ]);
    const perDate = new Map<string, { present: number; total: number }>();
    rows.forEach((r) => {
      const k = dateStr(r.date);
      const v = perDate.get(k) ?? { present: 0, total: 0 };
      v.total += 1;
      if (r.status === AttendanceStatus.PRESENT || r.status === AttendanceStatus.LATE) v.present += 1;
      perDate.set(k, v);
    });
    const real = sessions.map((s) => {
      const v = perDate.get(dateStr(s.date));
      return {
        id: String(s.id), number: s.number, date: dateStr(s.date), status: s.status,
        presentCount: v?.present ?? 0, total: v?.total ?? 0, lockedBy: s.lockedBy,
      };
    });
    const last = sessions.length ? Math.max(...sessions.map((s) => s.number)) : 0;
    const future = Array.from({ length: Math.max(0, TOTAL_SESSIONS - last) }, (_, i) => ({
      id: `future-${last + i + 1}`, number: last + i + 1, date: null, status: 'future',
      presentCount: 0, total: 0, lockedBy: null,
    }));
    return [...real, ...future];
  }

  async createSession(sectionId: string, dto: CreateSessionDto) {
    await this.assertSection(sectionId);
    const section = await this.sectionRepo.findOne({ where: { id: sectionId } });
    if (!section) throw new NotFoundException('Không tìm thấy lớp học phần');
    const list = await this.sessionRepo.find({ where: { sectionId }, order: { number: 'ASC' } });
    if (list.some((s) => s.status === SessionStatus.OPEN)) throw new ConflictException('Đang có một buổi học chưa khóa sổ');
    if (list.length >= TOTAL_SESSIONS) throw new BadRequestException(`Lớp học phần đã đủ ${TOTAL_SESSIONS} buổi`);
    const date = dto.date ?? todayStr();
    if (list.some((s) => dateStr(s.date) === date)) throw new ConflictException('Ngày này đã có buổi học');
    const number = (list.length ? Math.max(...list.map((s) => s.number)) : 0) + 1;
    const saved = await this.sessionRepo.save(this.sessionRepo.create({ sectionId, number, date, status: SessionStatus.OPEN }));
    return { id: String(saved.id), number: saved.number, date: dateStr(saved.date), status: saved.status };
  }

  // ---------- Chi tiết một buổi ----------
  async getSession(id: string) {
    const s = await this.findSession(id);
    await this.assertSection(s.sectionId);
    const [enrolls, rows] = await Promise.all([this.enrollmentsOf(s.sectionId), this.attendanceOf(s.sectionId)]);
    const byEnroll = new Map<string, Attendance[]>();
    rows.forEach((r) => {
      const k = String(r.enrollmentId);
      byEnroll.set(k, [...(byEnroll.get(k) ?? []), r]);
    });
    const sDate = dateStr(s.date);
    return {
      note: s.note ?? '',
      records: enrolls.map((e) => {
        const mine = byEnroll.get(String(e.id)) ?? [];
        const current = mine.find((r) => dateStr(r.date) === sDate);
        // số buổi vắng KHÔNG phép trước buổi này (vắng có phép / đi muộn không tính)
        const absentBefore = mine.filter((r) => r.status === AttendanceStatus.ABSENT && dateStr(r.date) < sDate).length;
        return this.toRecord(e, absentBefore, current?.status ?? null);
      }),
    };
  }

  // ---------- Lưu / khóa sổ ----------
  async saveSession(id: string, dto: SaveAttendanceDto, userName: string | null) {
    const s = await this.findSession(id);
    await this.assertSection(s.sectionId);
    if (s.status === SessionStatus.LOCKED) throw new ConflictException('Buổi học đã khóa sổ, không thể chỉnh sửa');

    // Chỉ sinh viên ĐANG HỌC mới điểm danh / bị tính khi khóa sổ
    const enrolls = (await this.enrollmentsOf(s.sectionId)).filter((e) => isEligible(e.student));
    const known = new Set(enrolls.map((e) => String(e.student.id)));
    const incoming = new Map<string, AttendanceStatus>();
    for (const r of dto.records) {
      if (!known.has(r.studentId)) {
        throw new BadRequestException(`Sinh viên ${r.studentId} không thuộc lớp học phần này hoặc không còn ở trạng thái đang học`);
      }
      incoming.set(r.studentId, r.status);
    }
    if (dto.lock && incoming.size !== enrolls.length) {
      throw new BadRequestException(`Còn ${enrolls.length - incoming.size} sinh viên chưa điểm danh`);
    }

    await this.ds.transaction(async (m) => {
      const attRepo = m.getRepository(Attendance);
      const existing = enrolls.length
        ? await attRepo.find({ where: { enrollmentId: In(enrolls.map((e) => e.id)), date: s.date } })
        : [];
      const exMap = new Map(existing.map((a) => [String(a.enrollmentId), a]));
      const toSave: Attendance[] = [];
      const toRemove: Attendance[] = [];
      for (const e of enrolls) {
        const st = incoming.get(String(e.student.id));
        const ex = exMap.get(String(e.id));
        if (!st) { if (ex) toRemove.push(ex); continue; } // bỏ chọn => xóa dòng điểm danh
        if (ex) { ex.status = st; toSave.push(ex); }
        else toSave.push(attRepo.create({ enrollmentId: e.id, date: s.date, status: st }));
      }
      if (toRemove.length) await attRepo.remove(toRemove);
      if (toSave.length) await attRepo.save(toSave);

      s.note = dto.note?.trim() || null;
      if (dto.lock) {
        s.status = SessionStatus.LOCKED;
        s.lockedBy = userName;
        s.lockedAt = new Date();
      }
      await m.getRepository(AttendanceSession).save(s);
    });
    // Khóa sổ buổi học => cộng dồn điểm chuyên cần sang bảng điểm. Lỗi ở đây không được làm hỏng việc khóa sổ.
    if (dto.lock) {
      try { await syncAttendanceScores(this.ds, [Number(s.sectionId)]); }
      catch { /* điểm sẽ được đồng bộ lại khi mở trang Nhập điểm */ }
    }
    return { ok: true };
  }
}