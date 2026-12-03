import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Student } from '../../entities/student.entity';
import { StudentClass } from '../../entities/student-class.entity';
import {
  StudentStatus,
  StudentStatusValue,
} from '../../entities/student-status.entity';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { QueryStudentDto } from './dto/query-student.dto';
import { ChangeStatusDto } from './dto/change-status.dto';
import { todayStr } from './validators/is-not-future-date';
import { ALL_SCOPE, Scope, ScopeService } from '../scope/scope.service';

@Injectable()
export class StudentsService {
  constructor(
    @InjectRepository(Student)
    private readonly studentRepo: Repository<Student>,
    @InjectRepository(StudentClass)
    private readonly classRepo: Repository<StudentClass>,
    @InjectRepository(StudentStatus)
    private readonly statusRepo: Repository<StudentStatus>,
    private readonly dataSource: DataSource,
    private readonly scope: ScopeService,
  ) {}

  // ---------- Phân quyền theo phạm vi (giảng viên) ----------
  // Admin/staff: toàn quyền. Giảng viên: xem sinh viên lớp mình làm CVHT + sinh viên học lớp học phần mình dạy;
  // chỉ được sửa / đổi trạng thái sinh viên thuộc lớp mình làm CVHT. Không thêm / lưu trữ / khôi phục hồ sơ.
  private async assertAccess(studentId: string, user: any, write: boolean) {
    if (!user) return; // gọi nội bộ
    const sc = await this.scope.of(user);
    if (sc.all) return;
    const [st] = await this.dataSource.query(`SELECT class_id FROM students WHERE id = ?`, [studentId]);
    if (!st) return; // để luồng cũ trả 404
    if (sc.advisorClassIds.includes(Number(st.class_id))) return;
    if (!write && sc.currentSectionIds.length) {
      const [r] = await this.dataSource.query(
        `SELECT 1 AS x FROM enrollments WHERE student_id = ? AND status <> 'dropped'
         AND section_id IN (${sc.currentSectionIds.map(() => '?').join(',')}) LIMIT 1`, [studentId, ...sc.currentSectionIds]);
      if (r) return;
    }
    throw new ForbiddenException(write
      ? 'Bạn chỉ được chỉnh sửa sinh viên thuộc lớp mình làm cố vấn học tập'
      : 'Bạn chỉ được xem sinh viên thuộc lớp mình phụ trách');
  }

  private async requireStaff(user: any, message: string) {
    if (user && !(await this.scope.of(user)).all) throw new ForbiddenException(message);
  }

  /** Điều kiện SQL thô (bảng students có alias s) cho thống kê */
  private scopeCond(sc: Scope): { sql: string; params: any[] } {
    if (sc.all) return { sql: '1 = 1', params: [] };
    const parts: string[] = []; const params: any[] = [];
    if (sc.advisorClassIds.length) { parts.push(`s.class_id IN (${sc.advisorClassIds.map(() => '?').join(',')})`); params.push(...sc.advisorClassIds); }
    if (sc.currentSectionIds.length) {
      parts.push(`s.id IN (SELECT e.student_id FROM enrollments e WHERE e.status <> 'dropped' AND e.section_id IN (${sc.currentSectionIds.map(() => '?').join(',')}))`);
      params.push(...sc.currentSectionIds);
    }
    return { sql: parts.length ? `(${parts.join(' OR ')})` : '1 = 0', params };
  }

  // ---------- Kiểm tra mã trùng (tính cả hồ sơ đã lưu trữ) ----------
  async isCodeAvailable(code: string, excludeId?: string): Promise<boolean> {
    const qb = this.studentRepo
      .createQueryBuilder('s')
      .withDeleted()
      .where('s.studentCode = :code', { code });
    if (excludeId) qb.andWhere('s.id <> :excludeId', { excludeId });
    return (await qb.getCount()) === 0;
  }

  private async assertCodeAvailable(code: string, excludeId?: string) {
    if (!(await this.isCodeAvailable(code, excludeId))) {
      throw new ConflictException(
        `Mã sinh viên "${code}" đã tồn tại (có thể ở hồ sơ đã lưu trữ)`,
      );
    }
  }

  private async assertClassUsable(classId: string) {
    const cls = await this.classRepo.findOne({ where: { id: classId } });
    if (!cls)
      throw new BadRequestException(`Lớp có id=${classId} không tồn tại`);
    if (!cls.isActive)
      throw new BadRequestException(
        `Lớp "${cls.classCode}" đã ngừng hoạt động`,
      );
  }

  private rethrowDuplicate(e: any): never {
    if (e?.code === 'ER_DUP_ENTRY')
      throw new ConflictException('Mã sinh viên đã tồn tại');
    if (e?.code === 'ER_CHECK_CONSTRAINT_VIOLATED')
      throw new BadRequestException('Dữ liệu vi phạm ràng buộc CHECK');
    if (e?.sqlState === '45000') throw new BadRequestException(e.sqlMessage);
    throw e;
  }

  // ---------- Danh sách lớp cho ô chọn (chỉ đọc) ----------
  async listClassOptions(user?: any) {
    const rows = await this.classRepo.find({
      where: { isActive: true },
      select: { id: true, classCode: true, className: true, majorName: true, academicYear: true },
      order: { majorName: 'ASC', classCode: 'ASC' },
    });
    const sc = user ? await this.scope.of(user) : ALL_SCOPE;
    if (sc.all) return rows;
    const ids = new Set<number>(sc.advisorClassIds);
    if (sc.currentSectionIds.length) {
      const r = await this.dataSource.query(
        `SELECT DISTINCT s.class_id AS id FROM students s JOIN enrollments e ON e.student_id = s.id AND e.status <> 'dropped'
         WHERE e.section_id IN (${sc.currentSectionIds.map(() => '?').join(',')})`, sc.currentSectionIds);
      r.forEach((x: any) => ids.add(Number(x.id)));
    }
    return rows.filter((c) => ids.has(Number(c.id)));
  }

  // ---------- Thống kê theo trạng thái hiện tại ----------
  async stats(user?: any) {
    const sc = user ? await this.scope.of(user) : ALL_SCOPE;
    const cond = this.scopeCond(sc);
    const total = sc.all
      ? await this.studentRepo.count()
      : Number((await this.dataSource.query(`SELECT COUNT(*) AS c FROM students s WHERE s.deleted_at IS NULL AND ${cond.sql}`, cond.params))[0].c);
    const rows: { status: string; c: string | number }[] = await this.dataSource.query(
      `SELECT v.status AS status, COUNT(*) AS c
         FROM students s
         JOIN v_student_current_status v ON v.student_id = s.id
        WHERE s.deleted_at IS NULL AND ${cond.sql}
        GROUP BY v.status`, cond.params);
    const by: Record<string, number> = {};
    rows.forEach((r) => (by[r.status] = Number(r.c)));
    return {
      total,
      studying: by['studying'] ?? 0,
      reserved: by['reserved'] ?? 0,
      dropped: by['dropped'] ?? 0,
      graduated: by['graduated'] ?? 0,
    };
  }

  // ---------- Thêm mới ----------
  async create(dto: CreateStudentDto, userId: string | null, user?: any) {
    await this.requireStaff(user, 'Chỉ quản trị viên / nhân viên mới được thêm sinh viên');
    await this.assertCodeAvailable(dto.studentCode);
    await this.assertClassUsable(dto.classId);

    try {
      const saved = await this.dataSource.transaction(async (em) => {
        const student = await em.save(
          em.create(Student, {
            studentCode: dto.studentCode,
            fullName: dto.fullName,
            dateOfBirth: dto.dateOfBirth,
            gender: dto.gender ?? null,
            email: dto.email,
            phone: dto.phone ?? null,
            hometown: dto.hometown ?? null, // FIX: trước đây thiếu dòng này nên Quê quán không được lưu
            classId: dto.classId,
          }),
        );
        await em.save(
          em.create(StudentStatus, {
            studentId: student.id,
            status: StudentStatusValue.STUDYING,
            reason: 'Nhập học',
            effectiveDate: todayStr(),
            createdBy: userId,
          }),
        );
        return student;
      });
      return this.findOne(saved.id);
    } catch (e) {
      this.rethrowDuplicate(e);
    }
  }

  // ---------- Danh sách: tìm kiếm + lọc + phân trang ----------
  async findAll(query: QueryStudentDto, user?: any) {
    const { q, classId, gender, status, archived, academicYear, page = 1, limit = 20 } = query;

    const qb = this.studentRepo
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.studentClass', 'c');

    const sc = user ? await this.scope.of(user) : ALL_SCOPE;
    if (!sc.all) {
      const parts: string[] = [];
      if (sc.advisorClassIds.length) parts.push('s.classId IN (:...scopeClasses)');
      if (sc.currentSectionIds.length) parts.push(`s.id IN (SELECT e.student_id FROM enrollments e WHERE e.status <> 'dropped' AND e.section_id IN (:...scopeSections))`);
      qb.andWhere(parts.length ? `(${parts.join(' OR ')})` : '1 = 0', { scopeClasses: sc.advisorClassIds, scopeSections: sc.currentSectionIds });
    }

    if (archived) qb.withDeleted().andWhere('s.deletedAt IS NOT NULL');

    if (q?.trim()) {
      qb.andWhere('(s.studentCode LIKE :kw OR s.fullName LIKE :kw)', { kw: `%${q.trim()}%` });
    }
    if (classId) qb.andWhere('s.classId = :classId', { classId });
    if (gender) qb.andWhere('s.gender = :gender', { gender });
    if (academicYear) qb.andWhere('c.academicYear = :ay', { ay: academicYear });
    if (status) {
      qb.andWhere(
        's.id IN (SELECT v.student_id FROM v_student_current_status v WHERE v.status = :status)',
        { status },
      );
    }

    const [rows, total] = await qb
      .orderBy('s.studentCode', 'ASC')
      .addOrderBy('s.id', 'ASC') // phụ, để thứ tự ổn định khi trùng
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      data: await this.attachCurrentStatus(rows),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  private async attachCurrentStatus(students: Student[]) {
    if (!students.length) return [];
    const ids = students.map((s) => s.id);
    const rows: { student_id: string; status: string; effective_date: string }[] =
      await this.dataSource.query(
        `SELECT student_id, status, effective_date
           FROM v_student_current_status
          WHERE student_id IN (${ids.map(() => '?').join(',')})`,
        ids,
      );
    const map = new Map(rows.map((r) => [String(r.student_id), r]));
    return students.map((s) => ({
      ...s,
      currentStatus: map.get(String(s.id))?.status ?? null,
    }));
  }

  // ---------- Xem chi tiết ----------
  async findOne(id: string, withArchived = false, user?: any) {
    await this.assertAccess(id, user, false);
    const student = await this.studentRepo.findOne({
      where: { id },
      relations: { studentClass: true },
      withDeleted: withArchived,
    });
    if (!student)
      throw new NotFoundException(`Không tìm thấy sinh viên id=${id}`);
    const [withStatus] = await this.attachCurrentStatus([student]);
    return withStatus;
  }

  // ---------- Cập nhật hồ sơ ----------
  async update(id: string, dto: UpdateStudentDto, user?: any) {
    await this.assertAccess(id, user, true);
    if (user && dto.classId) {
      const sc = await this.scope.of(user);
      if (!sc.all && !sc.advisorClassIds.includes(Number(dto.classId)))
        throw new ForbiddenException('Chỉ được chuyển sinh viên vào lớp mình làm cố vấn học tập');
    }
    const student = await this.studentRepo.findOne({ where: { id } });
    if (!student)
      throw new NotFoundException(`Không tìm thấy sinh viên id=${id}`);

    if (dto.studentCode && dto.studentCode !== student.studentCode) {
      await this.assertCodeAvailable(dto.studentCode, id);
    }
    if (dto.classId && dto.classId !== student.classId) {
      await this.assertClassUsable(dto.classId);
    }

    try {
      await this.studentRepo.save(Object.assign(student, dto));
    } catch (e) {
      this.rethrowDuplicate(e);
    }
    return this.findOne(id);
  }

  // ---------- Đổi trạng thái (ghi thêm lịch sử) ----------
  async changeStatus(id: string, dto: ChangeStatusDto, userId: string | null, user?: any) {
    await this.assertAccess(id, user, true);
    const student = await this.studentRepo.findOne({ where: { id } });
    if (!student)
      throw new NotFoundException(`Không tìm thấy sinh viên id=${id}`);

    return this.statusRepo.save(
      this.statusRepo.create({
        studentId: id,
        status: dto.status,
        reason: dto.reason ?? null,
        effectiveDate: dto.effectiveDate,
        createdBy: userId,
      }),
    );
  }

  async statusHistory(id: string, user?: any) {
    await this.findOne(id, true, user);
    return this.statusRepo.find({
      where: { studentId: id },
      order: { effectiveDate: 'DESC', id: 'DESC' },
    });
  }

  // ---------- Lưu trữ / khôi phục ----------
  async archive(id: string, user?: any) {
    await this.requireStaff(user, 'Chỉ quản trị viên / nhân viên mới được lưu trữ hồ sơ sinh viên');
    const student = await this.studentRepo.findOne({ where: { id } });
    if (!student) throw new NotFoundException(`Không tìm thấy sinh viên id=${id} (hoặc đã lưu trữ)`);
    await this.studentRepo.softDelete(id);
    return { id, archived: true };
  }

  async restore(id: string, user?: any) {
    await this.requireStaff(user, 'Chỉ quản trị viên / nhân viên mới được khôi phục hồ sơ sinh viên');
    const student = await this.studentRepo.findOne({ where: { id }, withDeleted: true });
    if (!student)
      throw new NotFoundException(`Không tìm thấy sinh viên id=${id}`);
    if (!student.deletedAt)
      throw new BadRequestException('Hồ sơ này chưa bị lưu trữ');
    await this.studentRepo.restore(id);
    return { id, archived: false };
  }
}