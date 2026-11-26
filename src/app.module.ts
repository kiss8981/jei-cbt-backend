import { AdminQuestionImportModule } from './admin/question-import/admin.question-import.module';
import { AdminQuestionGroupModule } from './admin/question-group/admin.question-group.module';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { join } from 'path';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AppAuthModule } from './app/auth/app.auth.module';
import { AdminAuthModule } from './admin/auth/admin.auth.module';
import { AdminQuestionModule } from './admin/question/admin.question.module';
import { AdminUnitModule } from './admin/unit/admin.unit.module';
import { AppUnitModule } from './app/unit/app.unit.module';
import { AppExamModule } from './app/exam/app.exam.module';
import { AppQuestionSessionModule } from './app/question/session/app.question-session.module';
import { AdminUploadModule } from './admin/upload/admin.upload.module';
import { ScheduleModule } from '@nestjs/schedule';
import { AppQuestionWrongModule } from './app/question/wrong/app.question-wrong.module';
import { AdminQuestionSessionModule } from './admin/question/session/admin.question-session.module';
import { AdminExamModule } from './admin/exam/admin.exam.module';
import { NoticeModule } from './notice/notice.module';
import { NotificationModule } from './notification/notification.module';
import { AdminUserModule } from './admin/user/admin.user.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    TypeOrmModule.forRoot({
      type: 'mysql',
      host: process.env.MYSQL_HOST,
      port: Number(process.env.MYSQL_PORT),
      username: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE,
      entities: [join(__dirname, '/entities/**/*.js')],
      synchronize: true,
    }),
    JwtModule.register({
      secret: process.env.JWT_SECRET,
      signOptions: { expiresIn: '1h' },
    }),
    ScheduleModule.forRoot(),
    AdminAuthModule,
    AdminQuestionSessionModule,
    AdminQuestionModule,
    AdminQuestionGroupModule,
    AdminQuestionImportModule,
    AdminExamModule,
    AdminUnitModule,
    AdminUploadModule,
    AppAuthModule,
    AppExamModule,
    AppUnitModule,
    AppQuestionSessionModule,
    AppQuestionWrongModule,
    NoticeModule,
    NotificationModule,
    AdminUserModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
