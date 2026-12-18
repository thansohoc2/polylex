import { Global, Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { EntitlementsService } from './entitlements.service';
import { ReferralService } from './referral.service';

@Global()
@Module({
  controllers: [BillingController],
  providers: [BillingService, EntitlementsService, ReferralService],
  exports: [EntitlementsService],
})
export class BillingModule {}
