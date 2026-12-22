import { Body, Controller, Get, NotFoundException, Patch, Post, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { SuperAdminAuditInterceptor } from '../super-admin-audit.interceptor';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { GUARD_MODES, GuardMode, GuardService } from '../../guard/guard.service';

class GuardModeDto {
  @IsIn(GUARD_MODES) mode!: GuardMode;
}
class GuardUnblockDto {
  @IsString() @MaxLength(64) ip!: string;
}

/** FixIT Guard: what it saw, what it blocked, and the switch between watch and block */
@Controller('super-admin/guard')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
@UseInterceptors(SuperAdminAuditInterceptor)
export class GuardController {
  constructor(private readonly guard: GuardService) {}

  @Get()
  overview() {
    return this.guard.overview();
  }

  @Patch('mode')
  async setMode(@Body() dto: GuardModeDto, @Req() req: { user: { id: string } }) {
    return { mode: await this.guard.setMode(dto.mode, req.user.id) };
  }

  @Post('unblock')
  async unblock(@Body() dto: GuardUnblockDto, @Req() req: { user: { id: string } }) {
    const r = await this.guard.unblock(dto.ip, req.user.id);
    if (!r.ok) throw new NotFoundException('ไม่พบที่อยู่นี้ในรายการ');
    return r;
  }
}
