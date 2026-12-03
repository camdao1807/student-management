import { Module } from '@nestjs/common';
import { AdvisorsController } from './advisors.controller';
import { AdvisorsService } from './advisors.service';
import { LecturersController } from './lecturers.controller';
import { LecturersService } from './lecturers.service';


@Module({ controllers: [AdvisorsController, LecturersController], providers: [AdvisorsService, LecturersService] })
export class AdvisorsModule {}