import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { LineMessagingModule } from '../line-messaging/line-messaging.module';
import { GuardService } from './guard.service';
import { GuardMiddleware } from './guard.middleware';

@Module({
  imports:   [NotificationsModule, LineMessagingModule],
  providers: [GuardService, GuardMiddleware],
  exports:   [GuardService],
})
export class GuardModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(GuardMiddleware).forRoutes({ path: '{*splat}', method: RequestMethod.ALL });
  }
}
