import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { GradesService } from './grades.service';
import { QueryGradeDto } from './dto/query-grade.dto';
import { UpdateGradeDto } from './dto/update-grade.dto';
import { EnrollGradeDto } from './dto/enroll-grade.dto';
import { LockGradeDto } from './dto/lock-grade.dto';

@Controller('grades')
export class GradesController {
  constructor(private readonly service: GradesService) {}

  // Các route cố định đặt TRƯỚC ':id'. req.user = payload JWT (giảng viên chỉ thấy lớp học phần của mình).
  @Get('options') options(@Req() req: any) { return this.service.options(req.user); }
  @Get('sheet') sheet(@Query() q: QueryGradeDto, @Req() req: any) { return this.service.sheet(q, req.user); }
  @Get('summary') summary(@Query() q: QueryGradeDto, @Req() req: any) { return this.service.summaryFor(q, req.user); }
  @Get('trend') trend(@Query('courseId') courseId: string | undefined, @Req() req: any) {
    return this.service.trend(courseId ? Number(courseId) : undefined, req.user);
  }
  @Post('enroll') enroll(@Body() dto: EnrollGradeDto, @Req() req: any) { return this.service.enroll(dto, req.user); }
  @Post('lock') lock(@Body() dto: LockGradeDto, @Req() req: any) { return this.service.lock(dto, req.user); }

  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateGradeDto, @Req() req: any) {
    return this.service.update(id, dto, req.user);
  }
}