import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { StudentClass } from '../../entities/student-class.entity';
import { Student } from '../../entities/student.entity';
import { AdvisorClasseSection } from '../../entities/advisor-classe-section.entity';
import { CreateStudentClassDto } from './dto/create-student-class.dto';
import { UpdateStudentClassDto } from './dto/update-student-class.dto';
import { CurrentScopeService } from '../scope/current-scope.service';
import { LETTER_GPA } from '../grades/grades.constants'; // đổi đường dẫn nếu file hằng số điểm nằm chỗ khác

@Injectable()
export class StudentClassesService {
  constructor(
    @InjectRepository(StudentClass)
    private readonly classRepo: Repository<StudentClass>,
    @InjectRepository(Student)
    private readonly studentRepo: Repository<Student>,
    @InjectRepository(AdvisorClasseSection)
    private readonly advisorRepo: Repository<AdvisorClasseSection>,
    private readonly ds: DataSource,
    private readonly cur: CurrentScopeService,
  ) {}

  // Giảng viên: chỉ xem lớp mình phụ trách (CVHT hoặc có sinh viên học lớp học phần mình dạy); không tạo / sửa / xóa / phân lớp.
  private async requireStaff() {
    if (!(await this.cur.info()).all) throw new ForbiddenException('Chỉ quản trị viên / nhân viên mới được thực hiện thao tác này');
  }

  private async assertVisible(classId: string) {
    const info = await this.cur.info();
    if (!info.all && !info.classIds.includes(Number(classId))) throw new ForbiddenException('Bạn chỉ được xem lớp mình phụ trách');
  }

  private async studentWhere(classId: string) {
    const info = await this.cur.info();
    return info.all || info.advisorClassIds.includes(Number(classId))
      ? { classId }
      : { classId, id: In(info.studentIds.map(String)) };
  }

  // ===== LỚP HỌC =====

  // Danh sách lớp kèm sĩ số hiện tại
  async findAll(scope?: string) {
    const info = await this.cur.info();
    let classes = await this.classRepo.find({ order: { classCode: 'ASC' } });
    if (!info.all) {
      // scope=advisor: chỉ lớp mình làm CVHT. Mặc định (các trang khác): thêm cả lớp có sinh viên học môn mình dạy.
      const allowed = scope === 'advisor' ? info.advisorClassIds : info.classIds;
      classes = classes.filter((c) => allowed.includes(Number(c.id)));
    }

    const counts = await this.studentRepo
      .createQueryBuilder('s')
      .select('s.classId', 'classId')
      .addSelect('COUNT(*)', 'total')
      .groupBy('s.classId')
      .getRawMany<{ classId: string; total: string }>();

    const countMap = new Map(counts.map((c) => [String(c.classId), Number(c.total)]));

    // Lớp mình làm CVHT: sĩ số đầy đủ. Lớp khác (chỉ có sinh viên học lớp học phần mình dạy): chỉ đếm sinh viên trong phạm vi.
    const scopedMap = new Map<string, number>();
    if (!info.all && info.studentIds.length) {
      const scoped = await this.studentRepo
        .createQueryBuilder('s')
        .select('s.classId', 'classId')
        .addSelect('COUNT(*)', 'total')
        .where('s.id IN (:...ids)', { ids: info.studentIds })
        .groupBy('s.classId')
        .getRawMany<{ classId: string; total: string }>();
      scoped.forEach((c) => scopedMap.set(String(c.classId), Number(c.total)));
    }
    return classes.map((c) => ({
      ...c,
      studentCount:
        info.all || info.advisorClassIds.includes(Number(c.id))
          ? countMap.get(String(c.id)) ?? 0
          : scopedMap.get(String(c.id)) ?? 0,
    }));
  }

  async findOne(id: string) {
    const cls = await this.classRepo.findOneBy({ id });
    if (!cls) throw new NotFoundException('Không tìm thấy lớp');
    await this.assertVisible(id);
    return cls;
  }

  async create(dto: CreateStudentClassDto) {
    await this.requireStaff();
    const exists = await this.classRepo.findOneBy({ classCode: dto.classCode });
    if (exists) throw new ConflictException('Mã lớp đã tồn tại');
    return this.classRepo.save(this.classRepo.create(dto));
  }

  async update(id: string, dto: UpdateStudentClassDto) {
    await this.requireStaff();
    const cls = await this.findOne(id);

    if (dto.classCode && dto.classCode !== cls.classCode) {
      const exists = await this.classRepo.findOneBy({ classCode: dto.classCode });
      if (exists) throw new ConflictException('Mã lớp đã tồn tại');
    }

    return this.classRepo.save(Object.assign(cls, dto));
  }

  async remove(id: string) {
    await this.requireStaff();
    await this.findOne(id);

    const studentCount = await this.studentRepo.countBy({ classId: id });
    if (studentCount > 0) {
      throw new BadRequestException(
        `Lớp còn ${studentCount} sinh viên. Hãy chuyển hết sinh viên sang lớp khác rồi mới xóa.`,
      );
    }

    const advisorCount = await this.advisorRepo.countBy({ studentClassId: id });
    if (advisorCount > 0) {
      throw new BadRequestException('Lớp đã có phân công cố vấn nên không thể xóa. Bạn có thể tắt trạng thái hoạt động của lớp.');
    }

    await this.classRepo.delete(id);
    return { deleted: true };
  }

  // ===== BẢNG ĐIỂM TỔNG HỢP (CHỈ ĐỌC) =====

  /**
   * Điểm tổng hợp các học phần của sinh viên trong một lớp hành chính, qua mọi học kỳ.
   * Chỉ CVHT đang phụ trách lớp đó (hoặc admin / staff) được xem. Không có thao tác sửa / xóa.
   */
  async getGradeSummary(classId: string) {
    const info = await this.cur.info();
    if (!info.all && !info.advisorClassIds.includes(Number(classId))) {
      throw new ForbiddenException('Chỉ cố vấn học tập của lớp mới được xem điểm tổng hợp của lớp này');
    }
    const cls = await this.classRepo.findOneBy({ id: classId });
    if (!cls) throw new NotFoundException('Không tìm thấy lớp');

    const rows: any[] = await this.ds.query(
      `SELECT s.id AS studentId, s.student_code AS studentCode, s.full_name AS fullName,
              t.term_code AS termCode, t.term_name AS termName,
              sj.subject_code AS subjectCode, sj.subject_name AS subjectName, sj.credits AS credits,
              g.total_score AS total10, g.letter_grade AS letter
       FROM students s
       LEFT JOIN enrollments e ON e.student_id = s.id AND e.status <> 'dropped'
       LEFT JOIN grades g ON g.enrollment_id = e.id
       LEFT JOIN class_sections cs ON cs.id = e.section_id
       LEFT JOIN subjects sj ON sj.id = cs.subject_id
       LEFT JOIN terms t ON t.id = cs.term_id
       WHERE s.class_id = ? AND s.deleted_at IS NULL
       ORDER BY s.student_code, t.term_code, sj.subject_code`,
      [classId],
    );

    const r2 = (x: number) => Math.round(x * 100) / 100;
    const gpaOf = LETTER_GPA as Record<string, number>;
    const byStudent = new Map<string, any>();
    for (const r of rows) {
      const key = String(r.studentId);
      let st = byStudent.get(key);
      if (!st) {
        st = { studentId: key, studentCode: r.studentCode, fullName: r.fullName, subjects: [] as any[] };
        byStudent.set(key, st);
      }
      if (r.subjectCode) {
        st.subjects.push({
          termCode: r.termCode, term: r.termName, subjectCode: r.subjectCode, subjectName: r.subjectName,
          credits: Number(r.credits), total10: r.total10 === null ? null : Number(r.total10), letter: r.letter ?? null,
        });
      }
    }

    const students = [...byStudent.values()].map((st) => {
      const graded = st.subjects.filter((x: any) => x.letter);
      const credits = graded.reduce((s: number, x: any) => s + x.credits, 0);
      const gpaSum = graded.reduce((s: number, x: any) => s + x.credits * (gpaOf[x.letter] ?? 0), 0);
      const sum10 = graded.reduce((s: number, x: any) => s + x.credits * (x.total10 ?? 0), 0);
      const passedCodes = new Set(graded.filter((x: any) => x.letter !== 'F').map((x: any) => x.subjectCode));
      // Môn F nhưng đã học lại và đạt thì không tính là còn nợ
      const failedCount = graded.filter((x: any) => x.letter === 'F' && !passedCodes.has(x.subjectCode)).length;
      const gpa4 = credits ? r2(gpaSum / credits) : null;
      const warnings: string[] = [];
      if (gpa4 !== null && gpa4 < 2) warnings.push('GPA thấp');
      if (failedCount > 0) warnings.push('Nợ môn');
      return {
        studentId: st.studentId, studentCode: st.studentCode, fullName: st.fullName,
        gpa4, avg10: credits ? r2(sum10 / credits) : null,
        creditsGraded: credits,
        creditsEarned: graded.filter((x: any) => x.letter !== 'F').reduce((s: number, x: any) => s + x.credits, 0),
        failedCount, warnings, subjects: st.subjects,
      };
    });

    const withGpa = students.filter((s) => s.gpa4 !== null);
    return {
      class: { id: String(cls.id), classCode: cls.classCode, className: cls.className, academicYear: cls.academicYear },
      summary: {
        total: students.length,
        avgGpa4: withGpa.length ? r2(withGpa.reduce((s, x) => s + (x.gpa4 as number), 0) / withGpa.length) : null,
        warned: students.filter((s) => s.warnings.length).length,
      },
      students,
    };
  }

  // ===== PHÂN LỚP =====

  // Sinh viên đang học trong lớp này
  async getStudents(classId: string) {
    await this.findOne(classId);
    return this.studentRepo.find({
      where: await this.studentWhere(classId),
      select: { id: true, studentCode: true, fullName: true, email: true },
      order: { fullName: 'ASC' },
    });
  }

  // Sinh viên của các lớp khác (để chọn chuyển vào lớp này)
  async getAvailableStudents(classId: string) {
    await this.requireStaff();
    await this.findOne(classId);
    const students = await this.studentRepo
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.studentClass', 'c')
      .where('s.classId != :classId', { classId })
      .orderBy('s.fullName', 'ASC')
      .getMany();

    return students.map((s) => ({
      id: s.id,
      studentCode: s.studentCode,
      fullName: s.fullName,
      currentClassCode: s.studentClass?.classCode ?? '',
    }));
  }

  // Chuyển 1 hoặc nhiều sinh viên vào lớp này
  async assignStudents(classId: string, studentIds: string[]) {
    await this.requireStaff();
    const cls = await this.findOne(classId);
    if (!cls.isActive) {
      throw new BadRequestException('Lớp đang bị tắt hoạt động, không thể thêm sinh viên');
    }

    const students = await this.studentRepo.findBy({ id: In(studentIds) });
    if (students.length !== new Set(studentIds).size) {
      throw new NotFoundException('Có sinh viên không tồn tại');
    }

    await this.studentRepo.update({ id: In(studentIds) }, { classId });
    return { moved: students.length };
  }
}