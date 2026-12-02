import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { LecturersService } from './lecturers.service';

// Không có DELETE: giảng viên chỉ được khóa, không xóa → giữ nguyên lịch sử phân công.
@Controller('lecturers')
export class LecturersController {
  constructor(private readonly service: LecturersService) {}

  @Get() findAll(@Query() q: any) { return this.service.findAll(q); }

  // Các route cố định phải đặt TRƯỚC route ':id'
  @Get('stats') stats() { return this.service.stats(); }
  @Get('check') check(@Query() q: any) { return this.service.check(q); }

  @Get(':id') detail(@Param('id', ParseIntPipe) id: number) { return this.service.detail(id); }
  @Post() create(@Body() b: any) { return this.service.create(b); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.service.update(id, b); }
  @Patch(':id/lock') lock(@Param('id', ParseIntPipe) id: number) { return this.service.setActive(id, false); }
  @Patch(':id/unlock') unlock(@Param('id', ParseIntPipe) id: number) { return this.service.setActive(id, true); }
}
