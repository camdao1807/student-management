import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

// Lịch sử chuyển lớp của sinh viên. Lưu sẵn mã lớp / mã SV / tên SV tại thời điểm chuyển
// để lịch sử vẫn đúng dù sau này lớp hoặc sinh viên bị đổi tên / xóa.
@Entity('student_class_histories')
export class StudentClassHistory {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Index()
  @Column({ name: 'student_id', type: 'bigint' })
  studentId: string;

  @Column({ name: 'student_code', type: 'varchar', length: 30 })
  studentCode: string;

  @Column({ name: 'student_name', type: 'varchar', length: 150 })
  studentName: string;

  @Index()
  @Column({ name: 'from_class_id', type: 'bigint', nullable: true })
  fromClassId: string | null;

  @Column({ name: 'from_class_code', type: 'varchar', length: 30, nullable: true })
  fromClassCode: string | null;

  @Index()
  @Column({ name: 'to_class_id', type: 'bigint', nullable: true })
  toClassId: string | null;

  @Column({ name: 'to_class_code', type: 'varchar', length: 30, nullable: true })
  toClassCode: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}