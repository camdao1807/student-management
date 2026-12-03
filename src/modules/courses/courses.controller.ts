import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, SetMetadata } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { CoursesService } from './courses.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { QueryCourseDto } from './dto/query-course.dto';
import { PrerequisiteDto } from './dto/prerequisite.dto';

/** Chỉ admin / staff được thêm hoặc gỡ sinh viên */
const AdminOrStaff = () => SetMetadata(ROLES_KEY, ['admin', 'staff']);

// Không có DELETE môn học: ngưng giảng dạy bằng PATCH status = 'inactive' để giữ lịch sử điểm.
@Controller('courses')
export class CoursesController {
  constructor(private readonly service: CoursesService) {}

  @Get() findAll(@Query() q: QueryCourseDto) { return this.service.findAll(q); }

  // Các route cố định đặt TRƯỚC ':id'
  @Get('stats') stats() { return this.service.stats(); }
  @Get('options') options() { return this.service.options(); }

  @Get(':id') findOne(@Param('id', ParseIntPipe) id: number) { return this.service.findOne(id); }
  @Post() create(@Body() dto: CreateCourseDto) { return this.service.create(dto); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCourseDto) { return this.service.update(id, dto); }

  @Post(':id/prerequisites')
  addPre(@Param('id', ParseIntPipe) id: number, @Body() dto: PrerequisiteDto) { return this.service.addPrerequisite(id, dto); }

  @Delete(':id/prerequisites/:preId')
  removePre(@Param('id', ParseIntPipe) id: number, @Param('preId', ParseIntPipe) preId: number) {
    return this.service.removePrerequisite(id, preId);
  }

  @Get(':id/sections')
  sections(@Param('id', ParseIntPipe) id: number) { return this.service.sections(id); }

  @Get(':id/students')
  students(@Param('id', ParseIntPipe) id: number) { return this.service.students(id); }

  @AdminOrStaff()
  @Post(':id/students')
  addStudent(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.service.addStudent(id, b); }

  @AdminOrStaff()
  @Delete(':id/students/:enrollmentId')
  removeStudent(@Param('id', ParseIntPipe) id: number, @Param('enrollmentId', ParseIntPipe) eid: number) {
    return this.service.removeStudent(id, eid);
  }
}