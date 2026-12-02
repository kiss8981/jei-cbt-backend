import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { CustomValidationPipe } from './common/pipes/validation.pipe';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import * as morgan from 'morgan';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalPipes(new CustomValidationPipe());

  morgan.token('timestamp', () => new Date().toISOString());
  app.use(morgan(':timestamp - :method :url :status - :response-time ms'));

  // 한 서버에 환경을 여러 개 띄울 수 있게 포트와 바인딩 주소를 환경변수로 받는다.
  const port = Number(process.env.PORT) || 3000;
  if (process.env.HOST) await app.listen(port, process.env.HOST);
  else await app.listen(port);
}
bootstrap();
