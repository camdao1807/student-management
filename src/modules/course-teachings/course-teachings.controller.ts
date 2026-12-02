import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, SetMetadata } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { CourseTeachingsService } from './course-teachings.service';

/** Chỉ admin / staff được phân công giảng dạy (cùng metadata với @Roles nên RolesGuard chặn giảng viên và sinh viên bằng 403) */
const AdminOrStaff = () => SetMetadata(ROLES_KEY, ['admin', 'staff']);

@Controller('course-teachings')
export class CourseTeachingsController {
  constructor(private readonly s: CourseTeachingsService) {}

  @Get('options') options() { return this.s.options(); }
  @Get() list() { return this.s.list(); }

  @AdminOrStaff()
  @Post('sync') async sync() { return { changed: await this.s.syncCurrentTerm() }; }

  @AdminOrStaff()
  @Patch(':courseId') update(@Param('courseId', ParseIntPipe) courseId: number, @Body() b: any) { return this.s.update(courseId, b); }
}