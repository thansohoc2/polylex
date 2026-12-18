import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiExcludeEndpoint } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto, RefreshTokenDto, SocialLoginDto } from './dto/auth.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser, AuthUser } from './decorators/current-user.decorator';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 }, ip: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a new user' })
  @HttpCode(HttpStatus.CREATED)
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 }, ip: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login with email and password' })
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('refresh')
  // Refresh tokens are long random JWTs (not guessable) and many users can share
  // one carrier IP, so this only needs a generous flood cap.
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Refresh access token' })
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @ApiOperation({ summary: 'Logout and invalidate refresh token' })
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentUser() user: AuthUser) {
    return this.authService.logout(user.id);
  }

  @Post('social')
  // Provider tokens are verified server-side; keep a flood cap that tolerates carrier NAT.
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login or register with social provider (Google / Apple / Facebook / Zalo)' })
  @HttpCode(HttpStatus.OK)
  socialLogin(@Body() dto: SocialLoginDto) {
    return this.authService.socialLogin(dto);
  }

  @Post('demo')
  // Each call creates a user row. 30/hour/IP leaves room for many new
  // visitors behind one carrier IP; stale guests are purged by GuestCleanupScheduler.
  @Throttle({ default: { limit: 30, ttl: 3_600_000 }, ip: { limit: 30, ttl: 3_600_000 } })
  @ApiOperation({ summary: 'Issue demo access token for unauthenticated sessions' })
  @HttpCode(HttpStatus.OK)
  issueDemoSession() {
    return this.authService.issueDemoSession();
  }

  /**
   * Apple server-to-server notification webhook.
   * Apple POSTs application/x-www-form-urlencoded with a `payload` field
   * containing a signed JWT. Register this URL in Apple Developer Portal:
   * https://vocafree.com/api/v1/auth/apple/notifications
   */
  @Post('apple/notifications')
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @HttpCode(HttpStatus.OK)
  appleNotification(@Body('payload') payload: string) {
    return this.authService.handleAppleS2SNotification(payload ?? '');
  }
}
