import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../auth/decorators/current-user.decorator';
import { PersonalizationService } from './personalization.service';
import { RefreshInsightDto } from './personalization.dto';
import { CEFR_LEVELS } from '../paths/path-levels';

@ApiTags('personalization')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('personalization')
export class PersonalizationController {
  constructor(private readonly svc: PersonalizationService) {}

  @Get('insight')
  @ApiOperation({ summary: "The learner's profile and AI analysis for a language (latest path's language by default)" })
  // Can run an AI analysis when the cached one is stale.
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  getInsight(
    @CurrentUser() user: AuthUser,
    @Query('languageCode') languageCode?: string,
    @Query('targetCefrLevel') targetCefrLevel?: string,
  ) {
    return this.svc.getInsight(user.id, {
      languageCode: languageCode || undefined,
      // Preview the plan for the level picked in the path generator.
      targetCefrLevel: targetCefrLevel && CEFR_LEVELS.includes(targetCefrLevel) ? targetCefrLevel : undefined,
    });
  }

  @Post('insight/refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-analyse the learner now, optionally with pronunciation gym results' })
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  refresh(@CurrentUser() user: AuthUser, @Body() dto: RefreshInsightDto) {
    return this.svc.getInsight(user.id, {
      languageCode: dto.languageCode,
      refresh: true,
      pronunciation: dto.pronunciation,
    });
  }
}
