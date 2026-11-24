import { Controller, Get, Param, StreamableFile } from '@nestjs/common';
import { GoogleWebAppClient } from './google-web-app.client';

// 드라이브 사진은 공개하지 않습니다. 로그인한 사람이 /api/drive/(파일 ID)를 열면
// 서버가 getPhoto로 사진을 받아 보여 줍니다.
interface GooglePhoto {
  mimeType: string;
  base64: string;
}

@Controller('api/drive')
export class DrivePhotoController {
  constructor(private readonly google: GoogleWebAppClient) {}

  @Get(':fileId')
  async getPhoto(@Param('fileId') fileId: string): Promise<StreamableFile> {
    const photo = await this.google.call<GooglePhoto>('getPhoto', { id: fileId });
    return new StreamableFile(Buffer.from(photo.base64, 'base64'), { type: photo.mimeType });
  }
}
