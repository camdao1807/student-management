import { SetMetadata } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

/**
 * Chỉ admin / staff / giảng viên (advisor) được gọi API; sinh viên bị RolesGuard chặn (403).
 * Dùng cùng metadata với @Roles(...) nên không cần sửa RolesGuard.
 */
export const StaffOrLecturer = () => SetMetadata(ROLES_KEY, ['admin', 'staff', 'advisor']);
