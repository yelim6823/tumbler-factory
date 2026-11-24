import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ApiExceptionFilter } from './api-exception.filter';
import { AppModule } from './app.module';
import {
  getGeminiInfo,
  getIntegrationStatusLine,
  getStorageInfo,
  validateGeminiMode,
  validateNotebookLmMode,
} from './storage-mode';

async function bootstrap(): Promise<void> {
  // 판독 방식이 맞지 않으면 서버를 켜지 않고 고칠 방법을 한 줄로 보여 줍니다.
  try {
    validateGeminiMode();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'GEMINI_MODE 설정을 확인하세요.');
    process.exit(1);
  }

  // 근거 확인 방식(NOTEBOOKLM_MODE)이 맞지 않아도 서버를 켜지 않고 고칠 방법을 보여 줍니다.
  try {
    validateNotebookLmMode();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'NOTEBOOKLM_MODE 설정을 확인하세요.');
    process.exit(1);
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const publicDirectory = path.join(process.cwd(), 'public');

  // 검사 기록과 사진을 저장할 runtime, runtime/uploads 폴더가 없으면 만듭니다.
  const runtimeDirectory = path.join(process.cwd(), 'runtime');
  const uploadsDirectory = path.join(runtimeDirectory, 'uploads');
  mkdirSync(uploadsDirectory, { recursive: true });

  // 사진 여러 장을 한 번에 보내도 받도록 요청 크기 한도를 50mb로 올립니다.
  app.useBodyParser('json', { limit: '50mb' });

  // 로그인 상태를 서버 메모리에 저장합니다.
  app.use(
    session({
      secret: process.env.SESSION_SECRET ?? 'tumbler-factory-training-session',
      resave: false,
      saveUninitialized: false,
    }),
  );

  // 브라우저가 옛 화면을 기억하지 않게 합니다.
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  // 로그인 주소 셋을 뺀 /api 주소는 로그인한 사람에게만 답합니다.
  app.use((request: Request, response: Response, next: NextFunction) => {
    const isApi = request.path === '/api' || request.path.startsWith('/api/');
    if (!isApi) {
      next();
      return;
    }

    const publicEndpoint =
      (request.method === 'GET' && request.path === '/api/session') ||
      (request.method === 'POST' && request.path === '/api/login') ||
      (request.method === 'POST' && request.path === '/api/logout');

    if (publicEndpoint || request.session.user) {
      next();
      return;
    }

    response.status(401).json({ error: '로그인이 필요합니다.' });
  });

  // 등록한 사진은 /uploads 주소로 보냅니다.
  app.use('/uploads', express.static(uploadsDirectory));

  // public 폴더의 파일을 보내고, 없는 화면 주소에는 index.html을 보냅니다.
  app.use(express.static(publicDirectory));
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.path.startsWith('/api')) {
      next();
      return;
    }

    response.sendFile(path.join(publicDirectory, 'index.html'), (error?: Error) => {
      if (error) next(error);
    });
  });

  app.useGlobalFilters(new ApiExceptionFilter());
  const port = Number(process.env.PORT ?? 4185);
  await app.listen(port, '127.0.0.1');
  console.log(`품질 대시보드 서버 실행 중: http://127.0.0.1:${port}`);
  console.log(`저장소: ${getStorageInfo().label}`);
  console.log(`Gemini 판독: ${getGeminiInfo().gemini_label}`);
  console.log(getIntegrationStatusLine());
}

void bootstrap();
