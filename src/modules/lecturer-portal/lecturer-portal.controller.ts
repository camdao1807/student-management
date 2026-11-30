import { Controller, Get, Req } from '@nestjs/common';
import { LecturerPortalService } from './lecturer-portal.service';

@Controller('lecturer-portal')
export class LecturerPortalController {
  constructor(private readonly s: LecturerPortalService) {}

  @Get('overview') overview(@Req() req: any) { return this.s.overview(req.user); }

  // Nhắc việc hiển thị ở chuông thông báo của giảng viên
  @Get('notices') notices(@Req() req: any) { return this.s.notices(req.user); }
}
