import { Module } from '@nestjs/common';
import { LecturerPortalController } from './lecturer-portal.controller';
import { LecturerPortalService } from './lecturer-portal.service';

@Module({ controllers: [LecturerPortalController], providers: [LecturerPortalService] })
export class LecturerPortalModule {}
