import { Module } from '@nestjs/common';
import { SecurityApprovalService } from './security-approval.service';
import { SecurityApprovalController } from './security-approval.controller';
import { ApprovalRequestController } from './requests/approval-request.controller';
import { ApprovalRequestService } from './requests/approval-request.service';
import { KashierClient } from './requests/kashier.client';
import { PassportStorage } from './requests/passport-storage';
import { PaymentSyncService } from './requests/payment-sync.service';
import { DatabaseService } from '../database/database.service';

@Module({
  controllers: [SecurityApprovalController, ApprovalRequestController],
  providers: [
    SecurityApprovalService,
    ApprovalRequestService,
    PaymentSyncService,
    KashierClient,
    PassportStorage,
    DatabaseService,
  ],
})
export class SecurityApprovalModule {}
