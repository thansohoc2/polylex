import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { GuestCleanupScheduler } from './guest-cleanup.scheduler';

@Module({
  controllers: [UsersController],
  providers: [UsersService, GuestCleanupScheduler],
  exports: [UsersService],
})
export class UsersModule {}
