import { Module } from '@nestjs/common';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';
import { CarrierWalletModule } from '../carrier-wallet/carrier-wallet.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { AccountingModule } from '../accounting/accounting.module';
import { JournalModule } from '../journal/journal.module';
import { LineMessagingModule } from '../line-messaging/line-messaging.module';

@Module({
  imports:     [CarrierWalletModule, AuditLogModule, NotificationsModule, ExpensesModule, AccountingModule, JournalModule, LineMessagingModule],
  controllers: [ShiftsController],
  providers:   [ShiftsService],
  exports:     [ShiftsService],
})
export class ShiftsModule {}
