import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';

// /api 주소에서 난 오류를 {"error": "한국어 문장"} 모양으로 답합니다.
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    if (request.path !== '/api' && !request.path.startsWith('/api/')) {
      response.status(500).end();
      return;
    }

    // 예상하지 못한 오류는 한국어 한 줄로 바꿉니다.
    let status = 500;
    let message = '서버에서 오류가 발생했습니다.';

    // 코드가 일부러 낸 오류는 그 문장을 그대로 보냅니다.
    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const detail = exception.getResponse();
      if (typeof detail === 'string') {
        message = detail;
      } else if (typeof detail === 'object' && detail !== null) {
        const body = detail as { error?: unknown; message?: unknown };
        const text = typeof body.message === 'string' ? body.message : body.error;
        if (typeof text === 'string') message = text;
        else if (Array.isArray(text)) message = text.join(' ');
      }
    }

    response.status(status).json({ error: message });
  }
}
