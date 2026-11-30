import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { StudentsService } from './students.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { QueryStudentDto } from './dto/query-student.dto';
import { CheckCodeDto } from './dto/check-code.dto';
import { ChangeStatusDto } from './dto/change-status.dto';

@Controller('students')
export class StudentsController {
  constructor(private readonly service: StudentsService) {}

  // req.user = payload JWT: { sub, username, role, refCode }
  private uid(req: any): string | null {
    const id = req?.user?.sub ?? req?.user?.id;
    return id === undefined || id === null ? null : String(id);
  }

  @Post()
  create(@Body() dto: CreateStudentDto, @Req() req: any) {
    return this.service.create(dto, this.uid(req), req.user);
  }

  @Get()
  findAll(@Query() query: QueryStudentDto, @Req() req: any) {
    return this.service.findAll(query, req.user);
  }

  // Các route cố định phải đặt TRƯỚC ':id'
  @Get('check-code')
  async checkCode(@Query() q: CheckCodeDto) {
    return { code: q.code, available: await this.service.isCodeAvailable(q.code, q.excludeId) };
  }

  @Get('stats')
  stats(@Req() req: any) {
    return this.service.stats(req.user);
  }

  @Get('classes-options')
  classOptions(@Req() req: any) {
    return this.service.listClassOptions(req.user);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.service.findOne(id, false, req.user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateStudentDto, @Req() req: any) {
    return this.service.update(id, dto, req.user);
  }

  @Post(':id/status')
  changeStatus(@Param('id') id: string, @Body() dto: ChangeStatusDto, @Req() req: any) {
    return this.service.changeStatus(id, dto, this.uid(req), req.user);
  }

  @Get(':id/status-history')
  statusHistory(@Param('id') id: string, @Req() req: any) {
    return this.service.statusHistory(id, req.user);
  }

  @Patch(':id/archive')
  archive(@Param('id') id: string, @Req() req: any) {
    return this.service.archive(id, req.user);
  }

  @Patch(':id/restore')
  restore(@Param('id') id: string, @Req() req: any) {
    return this.service.restore(id, req.user);
  }
}