import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsEmail, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../auth/decorators/current-user.decorator';
import { EntitlementsService } from './entitlements.service';
import { BillingService, RevenueCatEvent } from './billing.service';
import { ReferralService } from './referral.service';

class RedeemReferralDto {
  @ApiProperty({ example: 'K7P2QRM' }) @IsString() @MaxLength(32) code: string;
}

class ManualGrantDto {
  @ApiProperty({ required: false }) @IsOptional() @IsUUID() userId?: string;
  @ApiProperty({ required: false }) @ValidateIf((o) => !o.userId) @IsEmail() email?: string;
  @ApiProperty({ description: 'Days of PRO; omit for lifetime', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  days?: number;
  @ApiProperty({ example: 'bank_transfer' }) @IsString() source: string;
}

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly entitlements: EntitlementsService,
    private readonly billing: BillingService,
    private readonly referrals: ReferralService,
  ) {}

  @Get('referrals/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Own invite code, invite count and whether a code can still be redeemed' })
  getReferral(@CurrentUser() user: AuthUser) {
    return this.referrals.getSummary(user.id);
  }

  @Post('referrals/redeem')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply a friend\'s invite code: both get PRO days' })
  redeemReferral(@CurrentUser() user: AuthUser, @Body() dto: RedeemReferralDto) {
    return this.referrals.redeem(user.id, dto.code);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Current plan and today\'s usage of metered features' })
  getMine(@CurrentUser() user: AuthUser) {
    return this.entitlements.getSummary(user.id);
  }

  @Post('webhooks/revenuecat')
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @HttpCode(HttpStatus.OK)
  async revenueCatWebhook(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: { event?: RevenueCatEvent },
  ) {
    this.billing.assertRevenueCatAuth(authorization);
    const outcome = await this.billing.handleRevenueCatEvent(body?.event as RevenueCatEvent);
    return { outcome };
  }

  @Post('admin/grant')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADMIN: grant PRO manually (bank transfer, promo, B2B)' })
  grant(@CurrentUser() user: AuthUser, @Body() dto: ManualGrantDto) {
    if (user.role !== 'ADMIN') throw new ForbiddenException();
    return this.billing.grantManually({
      userId: dto.userId,
      email: dto.email,
      days: dto.days ?? null,
      source: dto.source,
      grantedBy: user.id,
    });
  }
}
