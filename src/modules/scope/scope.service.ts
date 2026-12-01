import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** Phạm vi dữ liệu của người đăng nhập. */
export interface Scope {
  /** true = admin / staff: không bị giới hạn */
  all: boolean;
  employeeId: number | null;
  /** Lớp hành chính mình đang làm cố vấn học tập (CVHT) */
  advisorClassIds: number[];
  /** Mọi lớp học phần mình được phân công giảng dạy (kể cả học kỳ cũ): dùng cho điểm số */
  sectionIds: number[];
  /** Chỉ các lớp học phần của học kỳ hiện tại: dùng để xác định sinh viên "đang phụ trách" */
  currentSectionIds: number[];
}

export const ALL_SCOPE: Scope = { all: true, employeeId: null, advisorClassIds: [], sectionIds: [], currentSectionIds: [] };

@Injectable()
export class ScopeService {
  constructor(private readonly ds: DataSource) {}

  /**
   * user = payload JWT (req.user): { sub, username, role, refCode }.
   * Giảng viên được nhận diện qua refCode (hoặc username) = employees.employee_code.
   */
  async of(user: any): Promise<Scope> {
    if (!user) throw new UnauthorizedException('Chưa đăng nhập');
    if (user.role === 'admin' || user.role === 'staff') return ALL_SCOPE;

    const none: Scope = { all: false, employeeId: null, advisorClassIds: [], sectionIds: [], currentSectionIds: [] };
    const code = user.refCode ?? user.username;
    if (!code) return none;
    const [emp] = await this.ds.query(`SELECT id FROM employees WHERE employee_code = ? AND is_active = 1 LIMIT 1`, [code]);
    if (!emp) return none;
    const employeeId = Number(emp.id);

    const classes = await this.ds.query(
      `SELECT DISTINCT student_class_id AS id FROM advisor_classe_sections
       WHERE employee_id = ? AND start_date <= CURDATE() AND (end_date IS NULL OR end_date >= CURDATE())`, [employeeId]);
    const sections = await this.ds.query(
      `SELECT id FROM class_sections WHERE employee_id = ? AND deleted_at IS NULL`, [employeeId]);
    const [term] = await this.ds.query(`SELECT id FROM terms ORDER BY is_current DESC, term_code DESC LIMIT 1`);
    const current = term
      ? await this.ds.query(`SELECT id FROM class_sections WHERE employee_id = ? AND term_id = ? AND deleted_at IS NULL`, [employeeId, term.id])
      : [];
    return {
      all: false, employeeId,
      currentSectionIds: current.map((r: any) => Number(r.id)),
      advisorClassIds: classes.map((r: any) => Number(r.id)),
      sectionIds: sections.map((r: any) => Number(r.id)),
    };
  }
}