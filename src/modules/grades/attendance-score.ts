import { DEFAULT_WEIGHTS, toLetter } from './grades.constants';

/**
 * Điểm chuyên cần tự tính từ điểm danh (dùng chung cho trang Điểm danh và trang Nhập điểm).
 *  - Mỗi buổi ĐÃ KHÓA SỔ mà sinh viên không vắng (có mặt / đi muộn / vắng có phép) được cộng 10 / 15 điểm.
 *  - Điểm cộng dồn qua từng buổi, đủ 15 buổi có mặt = 10 điểm.
 *  - Vắng không phép quá 20% số buổi (hơn 3 buổi) bị cấm thi: điểm cuối kỳ tính 0, điểm chữ F.
 */

/** Phải khớp với TOTAL_SESSIONS trong attendance.service.ts */
export const TOTAL_SESSIONS = 15;
export const BAN_ABSENT_PERCENT = 20;
export const MAX_ABSENT = Math.floor((TOTAL_SESSIONS * BAN_ABSENT_PERCENT) / 100);

type Querier = { query: (sql: string, params?: any[]) => Promise<any> };
const num = (x: any): number | null => (x === null || x === undefined ? null : Number(x));

/** Điểm chuyên cần (hệ 10, 2 chữ số thập phân) theo số buổi không vắng */
export const attendanceScoreOf = (attended: number) =>
  Math.min(10, Math.round(((10 * attended) / TOTAL_SESSIONS) * 100) / 100);

/** TK10 = CC*w1 + BT*w2 + GK*w3 + CK*w4. Bị cấm thi → CK tính 0, điểm F. */
export function computeGrade(
  v: { attendance: number | null; assignment: number | null; midterm: number | null; finalExam: number | null },
  banned: boolean,
) {
  const w = { a: DEFAULT_WEIGHTS.wAttendance, s: DEFAULT_WEIGHTS.wAssignment, m: DEFAULT_WEIGHTS.wMidterm, f: DEFAULT_WEIGHTS.wFinal };
  const done = v.attendance !== null && v.assignment !== null && v.midterm !== null && (v.finalExam !== null || banned);
  if (!done) return { total: null as number | null, letter: null as string | null, gpa: null as number | null };
  const fin = banned ? 0 : (v.finalExam as number);
  const total = Math.round(((v.attendance as number) * w.a + (v.assignment as number) * w.s + (v.midterm as number) * w.m + fin * w.f) / 10) / 10;
  const [letter, gpa] = banned ? ['F', 0] : toLetter(total);
  return { total, letter: letter as string | null, gpa: gpa as number | null };
}

/**
 * Đồng bộ điểm chuyên cần (và tổng kết / điểm chữ nếu đã đủ điểm) cho các lớp học phần.
 * Chỉ động vào lớp đã khóa sổ ít nhất một buổi điểm danh, lớp chưa điểm danh vẫn giữ điểm nhập tay.
 * Bỏ qua dòng điểm đã khóa sổ. Trả về số dòng được cập nhật.
 */
export async function syncAttendanceScores(q: Querier, sectionIds: number[]): Promise<number> {
  if (!sectionIds.length) return 0;
  const ph = sectionIds.map(() => '?').join(',');
  const count = (cond: string) =>
    `(SELECT COUNT(*) FROM attendances a JOIN attendance_sessions ls ON ls.section_id = e.section_id AND ls.date = a.date AND ls.status = 'locked'
      WHERE a.enrollment_id = e.id AND ${cond})`;
  const rows = await q.query(
    `SELECT g.id, g.attendance_score AS att, g.assignment_score AS asg, g.midterm_score AS mid, g.final_score AS fin,
            g.total_score AS total, g.letter_grade AS letter, g.is_passed AS passed,
            (SELECT COUNT(*) FROM attendance_sessions ls WHERE ls.section_id = e.section_id AND ls.status = 'locked') AS lockedSessions,
            ${count(`a.status <> 'absent'`)} AS attended,
            ${count(`a.status = 'absent'`)} AS absentCnt
     FROM grades g JOIN enrollments e ON e.id = g.enrollment_id AND e.status <> 'dropped'
     WHERE g.is_locked = 0 AND e.section_id IN (${ph})`,
    sectionIds);

  let changed = 0;
  for (const r of rows) {
    if (!Number(r.lockedSessions)) continue; // chưa khóa sổ buổi nào: giữ điểm nhập tay
    const att = attendanceScoreOf(Number(r.attended));
    const banned = Number(r.absentCnt) > MAX_ABSENT;
    const res = computeGrade({ attendance: att, assignment: num(r.asg), midterm: num(r.mid), finalExam: num(r.fin) }, banned);
    const passed = res.letter === null ? null : res.letter === 'F' ? 0 : 1;
    const same =
      num(r.att) === att && num(r.total) === res.total && (r.letter ?? null) === res.letter &&
      (r.passed === null || r.passed === undefined ? null : Number(r.passed)) === passed;
    if (same) continue;
    await q.query(
      `UPDATE grades SET attendance_score = ?, total_score = ?, letter_grade = ?, is_passed = ? WHERE id = ?`,
      [att, res.total, res.letter, passed, r.id]);
    changed += 1;
  }
  return changed;
}
