import { Controller, Get } from '@nestjs/common';
import { getOperationsInfo, type OperationsInfo } from './storage-mode';

// 지금 저장 방식(STORAGE_MODE)과 판독 방식(GEMINI_MODE)을 알려 줍니다.
@Controller('api/operations')
export class OperationsController {
  @Get()
  getOperations(): OperationsInfo {
    return getOperationsInfo();
  }
}
