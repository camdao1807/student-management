import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { StudentClassesService } from './student-classes.service';
import { CreateStudentClassDto } from './dto/create-student-class.dto';
import { UpdateStudentClassDto } from './dto/update-student-class.dto';
import { AssignStudentsDto } from './dto/assign-students.dto';
import { StaffOrLecturer } from '../scope/staff-or-lecturer.decorator';

@StaffOrLecturer()
@Controller('student-classes')
export class StudentClassesController {
  constructor(private readonly service: StudentClassesService) {}

  // ?scope=advisor: giảng viên chỉ lấy các lớp mình làm cố vấn học tập (trang Lớp học)
  @Get()
  findAll(@Query('scope') scope?: string) {
    return this.service.findAll(scope);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateStudentClassDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateStudentClassDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  // Bảng điểm tổng hợp (chỉ đọc) của lớp hành chính: chỉ CVHT của lớp (hoặc admin / staff)
  @Get(':id/grades')
  grades(@Param('id') id: string) {
    return this.service.getGradeSummary(id);
  }

  // Dữ liệu in danh sách lớp
  @Get(':id/roster')
  roster(@Param('id') id: string) {
    return this.service.getRoster(id);
  }

  // Lịch sử chuyển lớp (chỉ admin / staff, kiểm tra trong service)
  @Get(':id/history')
  history(@Param('id') id: string) {
    return this.service.getHistory(id);
  }

  @Get(':id/students')
  students(@Param('id') id: string) {
    return this.service.getStudents(id);
  }

  @Get(':id/available-students')
  availableStudents(@Param('id') id: string) {
    return this.service.getAvailableStudents(id);
  }

  @Post(':id/students')
  assign(@Param('id') id: string, @Body() dto: AssignStudentsDto) {
    return this.service.assignStudents(id, dto.studentIds);
  }

  // Xóa sinh viên khỏi lớp (chỉ admin / staff, kiểm tra trong service)
  @Delete(':id/students/:studentId')
  removeStudent(@Param('id') id: string, @Param('studentId') studentId: string) {
    return this.service.removeStudent(id, studentId);
  }
}