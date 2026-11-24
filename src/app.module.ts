import { Module } from '@nestjs/common';
import { ApiFallbackController } from './api-fallback.controller';
import { AuthController } from './auth.controller';
import { CatalogController } from './catalog.controller';
import { DrivePhotoController } from './drive-photo.controller';
import { EvidenceStore } from './evidence.store';
import { GeminiResultStore } from './gemini-result.store';
import { GoogleWebAppClient } from './google-web-app.client';
import { HomeController } from './home.controller';
import { InspectionsController } from './inspections.controller';
import { InspectionStore } from './inspection.store';
import { NotebookLmClient } from './notebooklm.client';
import { OperationsController } from './operations.controller';
import { PromptsController } from './prompts.controller';

// 없는 주소 처리(ApiFallbackController)는 맨 뒤에 둡니다.
@Module({
  controllers: [
    AuthController,
    CatalogController,
    InspectionsController,
    HomeController,
    OperationsController,
    DrivePhotoController,
    PromptsController,
    ApiFallbackController,
  ],
  providers: [InspectionStore, GoogleWebAppClient, GeminiResultStore, NotebookLmClient, EvidenceStore],
})
export class AppModule {}
