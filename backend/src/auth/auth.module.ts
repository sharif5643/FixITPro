import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AppPinService } from './app-pin.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { ModulesModule } from '../modules/modules.module';
import { AuthThrottlerGuard } from '../common/guards/auth-throttler.guard';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          // jsonwebtoken's StringValue type: '7d', '8h', '30m' …
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '7d') as `${number}${'s' | 'm' | 'h' | 'd'}`,
        },
      }),
      inject: [ConfigService],
    }),
    ModulesModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, AppPinService, JwtStrategy, GoogleStrategy, AuthThrottlerGuard],
  exports: [JwtModule],
})
export class AuthModule {}
