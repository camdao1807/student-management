import { Inject, Injectable, Scope as NestScope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { Scope, ScopeService } from './scope.service';

export interface ScopeInfo extends Scope {
  /** id sinh viên trong phạm vi (lớp CVHT + sinh viên học lớp học phần mình dạy). Rỗng nếu all = true */
  studentIds: number[];
  /** id lớp hành chính trong phạm vi */
  classIds: number[];
  /** Lớp học phần được điểm danh: lớp mình dạy trong học kỳ hiện tại + lớp được phân công dạy thay trong hôm nay */
  attendanceSectionIds: number[];
}

/**
 * Phạm vi dữ liệu của NGƯỜI ĐANG GỌI API, lấy từ req.user (do JwtAuthGuard gán).
 * Dùng được ở service mà không cần sửa controller. Service nào inject nó sẽ có vòng đời theo từng request.
 */
@Injectable({ scope: NestScope.REQUEST })
export class CurrentScopeService {
  private cache?: Promise<ScopeInfo>;

  constructor(
    @Inject(REQUEST) private readonly req: any,
    private readonly scope: ScopeService,
    private readonly ds: DataSource,
  ) {}

  info(): Promise<ScopeInfo> {
    return (this.cache ??= this.build());
  }

  /** Chuỗi id an toàn để nhúng vào SQL (chỉ gồm số) */
  lit(ids: number[]): string {
    return ids.length ? ids.map((n) => Number(n)).join(',') : 'NULL';
  }

  /** Điều kiện SQL giới hạn sinh viên; chuỗi rỗng nếu không bị giới hạn */
  studentCond(info: ScopeInfo, alias = 's'): string {
    return info.all ? '' : `${alias}.id IN (${this.lit(info.studentIds)})`;
  }

  private async build(): Promise<ScopeInfo> {
    const sc = await this.scope.of(this.req?.user);
    if (sc.all) return { ...sc, studentIds: [], classIds: [], attendanceSectionIds: [] };

    const parts: string[] = [];
    const params: number[] = [];
    if (sc.advisorClassIds.length) {
      parts.push(`s.class_id IN (${sc.advisorClassIds.map(() => '?').join(',')})`);
      params.push(...sc.advisorClassIds);
    }
    if (sc.currentSectionIds.length) {
      parts.push(`s.id IN (SELECT e.student_id FROM enrollments e WHERE e.status <> 'dropped' AND e.section_id IN (${sc.currentSectionIds.map(() => '?').join(',')}))`);
      params.push(...sc.currentSectionIds);
    }
    const rows = parts.length ? await this.ds.query(`SELECT s.id, s.class_id FROM students s WHERE ${parts.join(' OR ')}`, params) : [];

    let attendanceSectionIds = [...sc.currentSectionIds];
    try {
      const subs = await this.ds.query(
        `SELECT DISTINCT section_id AS id FROM substitute_teachings WHERE substitute_employee_id = ? AND teaching_date = CURDATE()`, [sc.employeeId]);
      attendanceSectionIds = [...new Set([...attendanceSectionIds, ...subs.map((r: any) => Number(r.id))])];
    } catch { /* bảng substitute_teachings chưa được tạo */ }

    return {
      ...sc,
      studentIds: rows.map((r: any) => Number(r.id)),
      classIds: [...new Set<number>([...sc.advisorClassIds, ...rows.map((r: any) => Number(r.class_id))])],
      attendanceSectionIds,
    };
  }
}