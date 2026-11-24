import { BadRequestException, Injectable } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  defectNames,
  type Inspection,
  type InspectionRecord,
  type InspectionRecordWithDefects,
  type InspectionWithDefects,
  type LocalState,
  type RecordDefect,
} from './inspection.types';
import { GoogleWebAppClient } from './google-web-app.client';
import { getStorageInfo } from './storage-mode';

// 저장 담당: 검사 기록과 사진을 읽고 쓰는 코드는 모두 이 파일에 있습니다.
// 화면 요청을 받는 코드는 이 파일만 부릅니다. 저장 방식(mock·live)은 storage-mode.ts 한 곳에서 고릅니다.

// Google 시트 inspections 탭의 한 줄
interface GoogleInspectionRow {
  inspection_id: string;
  product_id: string;
  inspected_at: string;
  revision: 'Rev.A' | 'Rev.B';
  weight_g: number | string | null;
  memo: string | null;
  decision: Inspection['decision'] | '';
  content_version: number | string;
}

// Google 시트 images 탭의 한 줄(사진 한 장)
interface GoogleImageRow {
  inspection_id: string;
  position: number | string;
  image_url: string;
}

// Google 시트 inspection_records 탭의 한 줄(판단 한 건). read는 칸의 값을 그대로 줍니다.
interface GoogleRecordRow {
  record_id: string;
  inspection_id: string;
  user_id: string | null;
  recorded_at: string;
  decision: string;
  weight_g: number | string | null;
  notes: string | null;
  content_version: number | string;
  change_reason: string | null;
}

interface GoogleInspectionData {
  inspections: GoogleInspectionRow[];
  images: GoogleImageRow[];
  inspection_records: GoogleRecordRow[];
  record_defects: RecordDefect[];
}

// 한 번 읽어 온 검사, 판단 기록, 기록별 불량
interface StateData {
  inspections: Inspection[];
  records: InspectionRecord[];
  defects: RecordDefect[];
}

// 화면이 보낸 data 주소 사진을 저장하기 좋게 나눈 것
export interface PreparedPhoto {
  name: string;
  mimeType: string;
  base64: string;
}

@Injectable()
export class InspectionStore {
  private readonly filePath = path.join(process.cwd(), 'runtime', 'local-state.json');

  constructor(private readonly google: GoogleWebAppClient) {}

  async getAll(): Promise<Inspection[]> {
    return (await this.loadState()).inspections;
  }

  // 지금 저장 방식에서 검사, 판단 기록, 기록별 불량을 읽어 옵니다.
  // Google 저장은 시트의 inspections, images, inspection_records, record_defects 탭을 read 한 번으로 함께 읽습니다.
  private async loadState(): Promise<StateData> {
    if (getStorageInfo().storage === 'live') return this.getGoogleState();
    const state = this.readLocalState();
    return { inspections: state.inspections, records: state.inspection_records, defects: state.record_defects };
  }

  async find(inspectionId: string): Promise<Inspection | undefined> {
    return (await this.getAll()).find((item) => item.inspection_id === inspectionId);
  }

  // ---- 마지막 판단 규칙 ----
  // 검사의 판정·메모·불량은 마지막 판단 기록(기록 버전이 가장 큰 것, 같으면 나중에 저장한 것)을 따릅니다.
  // 판단 기록이 없으면 지금까지처럼 보여 줍니다. 중량은 늘 검사 줄의 값을 씁니다.
  // 화면에 보여 줄 때만 쓰고, 고쳐서 저장할 검사(PATCH 등)는 find·getAll로 받은 그대로 씁니다.

  // 모든 검사를 마지막 판단대로 바꿔 돌려줍니다(상세 아닌 곳은 defects를 붙이지 않습니다).
  async getAllJudged(): Promise<Inspection[]> {
    const state = await this.loadState();
    return state.inspections.map((inspection) => this.applyLastJudgment(inspection, state).inspection);
  }

  // 검사 한 건을 마지막 판단대로 바꿔, 그 판단에서 고른 불량(defects)을 붙여 돌려줍니다.
  async findJudged(inspectionId: string): Promise<InspectionWithDefects | undefined> {
    const state = await this.loadState();
    const inspection = state.inspections.find((item) => item.inspection_id === inspectionId);
    if (!inspection) return undefined;
    const judged = this.applyLastJudgment(inspection, state);
    return { ...judged.inspection, defects: judged.defects };
  }

  // 한 검사의 판단 이력(최신이 맨 위): 기록 버전이 큰 것이 먼저이고, 같으면 나중에 저장한 것이 먼저입니다.
  // 판단마다 그 판단에서 고른 불량(defects)을 붙입니다.
  // 그 검사가 없으면 undefined입니다(검사 확인과 이력 읽기를 한 번에 합니다).
  async getRecords(inspectionId: string): Promise<InspectionRecordWithDefects[] | undefined> {
    const state = await this.loadState();
    if (!state.inspections.some((item) => item.inspection_id === inspectionId)) return undefined;
    return state.records
      .map((record, index) => ({ record, index }))
      .filter(({ record }) => record.inspection_id === inspectionId)
      .sort(
        (left, right) =>
          right.record.content_version - left.record.content_version ||
          right.record.recorded_at.localeCompare(left.record.recorded_at) ||
          right.index - left.index,
      )
      .map(({ record }) => ({
        ...record,
        defects: state.defects
          .filter((row) => row.record_id === record.record_id && row.defect_code in defectNames)
          .map((row) => ({ defect_code: row.defect_code, defect_name: defectNames[row.defect_code] })),
      }));
  }

  private applyLastJudgment(
    inspection: Inspection,
    state: { records: InspectionRecord[]; defects: RecordDefect[] },
  ): { inspection: Inspection; defects: Array<{ defect_code: string; defect_name: string }> } {
    let last: InspectionRecord | undefined;
    for (const record of state.records) {
      if (record.inspection_id !== inspection.inspection_id) continue;
      // 기록 버전이 큰 것이 마지막이고, 같으면 나중에 저장한 것(시각이 같으면 파일에서 뒤에 있는 것)이 마지막입니다.
      if (
        !last ||
        record.content_version > last.content_version ||
        (record.content_version === last.content_version && record.recorded_at >= last.recorded_at)
      ) {
        last = record;
      }
    }
    if (!last) return { inspection, defects: [] };

    const lastRecordId = last.record_id;
    const defects = state.defects
      .filter((row) => row.record_id === lastRecordId && row.defect_code in defectNames)
      .map((row) => ({ defect_code: row.defect_code, defect_name: defectNames[row.defect_code] }));
    return { inspection: { ...inspection, decision: last.decision, memo: last.notes }, defects };
  }

  // 검사 등록. live면 입력 검사 → 사진 savePhoto → 검사 줄과 사진 줄을 append 한 번으로 저장합니다.
  async register(inspection: Inspection, photos: PreparedPhoto[]): Promise<Inspection> {
    if (photos.length === 0) throw new BadRequestException('사진을 골라 주세요.');
    if (inspection.weight_g !== null && inspection.weight_g < 0) {
      throw new BadRequestException('중량은 0 이상의 숫자로 적어 주세요.');
    }

    if (getStorageInfo().storage === 'live') {
      const uploadedPhotos: Array<{ id: string }> = [];
      for (const photo of photos) {
        uploadedPhotos.push(await this.google.call<{ id: string }>('savePhoto', {
          name: photo.name,
          mimeType: photo.mimeType,
          base64: photo.base64,
        }));
      }

      // 드라이브 사진은 공개하지 않고 /api/drive/(파일 ID) 주소로 서버를 거쳐 봅니다.
      const savedInspection: Inspection = {
        ...inspection,
        images: uploadedPhotos.map(({ id }) => `/api/drive/${id}`),
      };
      await this.google.call('append', {
        rows: {
          inspections: [this.toGoogleInspectionRow(savedInspection)],
          images: savedInspection.images.map((image_url, index) => ({
            inspection_id: savedInspection.inspection_id,
            position: index + 1,
            image_url,
          })),
        },
      });
      return savedInspection;
    }

    const savedInspection: Inspection = {
      ...inspection,
      images: photos.map((photo) => this.saveLocalPhoto(photo)),
    };
    this.saveLocal(savedInspection);
    return savedInspection;
  }

  // 1번 탭 고치기(제품·검사일시·중량과 기록 버전)
  async update(inspection: Inspection): Promise<void> {
    if (getStorageInfo().storage === 'live') {
      await this.google.call('update', {
        tab: 'inspections',
        key: 'inspection_id',
        value: inspection.inspection_id,
        changes: {
          product_id: inspection.product_id,
          inspected_at: inspection.inspected_at,
          weight_g: inspection.weight_g,
          content_version: inspection.content_version,
        },
      });
      return;
    }

    this.saveLocal(inspection);
  }

  // 판단 저장: 판단 한 줄과 고른 불량 줄을 쌓고, 그 검사의 기록 버전(content_version)을 판단의 기록 버전으로 고칩니다.
  // 판단은 지우거나 덮어쓰지 않습니다. live면 Apps Script의 saveInspectionRecord가 두 탭과 검사 줄을 함께 고칩니다.
  async saveRecord(inspection: Inspection, record: InspectionRecord, defectCodes: string[]): Promise<void> {
    if (getStorageInfo().storage === 'live') {
      const result = await this.google.call<{ saved: number }>('saveInspectionRecord', {
        record,
        defects: defectCodes,
      });
      if (result.saved !== 1) throw new Error('판단을 저장하지 못했습니다.');
      return;
    }

    const state = this.readLocalState();
    const index = state.inspections.findIndex((item) => item.inspection_id === inspection.inspection_id);
    if (index >= 0) state.inspections[index] = { ...state.inspections[index], content_version: record.content_version };
    state.inspection_records.push(record);
    state.record_defects.push(...defectCodes.map((defect_code) => ({ record_id: record.record_id, defect_code })));
    this.writeLocalState(state);
  }

  // ---- 내 컴퓨터 저장(mock) ----

  // 파일을 읽어 세 목록을 모두 돌려줍니다. 예전 파일에 판단 목록이 없으면 빈 목록으로 시작합니다.
  private readLocalState(): Required<LocalState> {
    if (!existsSync(this.filePath)) return { inspections: [], inspection_records: [], record_defects: [] };
    const state = JSON.parse(readFileSync(this.filePath, 'utf8')) as LocalState;
    return {
      inspections: Array.isArray(state.inspections) ? state.inspections : [],
      inspection_records: Array.isArray(state.inspection_records) ? state.inspection_records : [],
      record_defects: Array.isArray(state.record_defects) ? state.record_defects : [],
    };
  }

  // 쓰는 도중 꺼져도 파일이 깨지지 않도록 임시 파일에 쓴 뒤 바꿔 넣습니다. 세 목록을 함께 씁니다.
  private writeLocalState(state: Required<LocalState>): void {
    const temporaryPath = `${this.filePath}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
    renameSync(temporaryPath, this.filePath);
  }

  private getLocalInspections(): Inspection[] {
    return this.readLocalState().inspections;
  }

  private saveLocal(inspection: Inspection): void {
    const state = this.readLocalState();
    const index = state.inspections.findIndex((item) => item.inspection_id === inspection.inspection_id);
    if (index < 0) state.inspections.push(inspection);
    else state.inspections[index] = inspection;
    this.writeLocalState(state);
  }

  private saveLocalPhoto(photo: PreparedPhoto): string {
    const uploadsDirectory = path.join(process.cwd(), 'runtime', 'uploads');
    mkdirSync(uploadsDirectory, { recursive: true });
    writeFileSync(path.join(uploadsDirectory, photo.name), Buffer.from(photo.base64, 'base64'));
    return `/uploads/${photo.name}`;
  }

  // ---- Google 저장(live) ----

  // 시트의 inspections, images, inspection_records, record_defects 탭을 read 한 번으로 읽어
  // 내 컴퓨터 저장 때와 같은 모양으로 맞춥니다. 아직 없는 탭은 read가 빈 목록으로 줍니다.
  private async getGoogleState(): Promise<StateData> {
    const result = await this.google.call<GoogleInspectionData>('read', {
      tabs: ['inspections', 'images', 'inspection_records', 'record_defects'],
    });
    const imagesByInspection = new Map<string, GoogleImageRow[]>();
    for (const image of result.images ?? []) {
      const images = imagesByInspection.get(image.inspection_id) ?? [];
      images.push(image);
      imagesByInspection.set(image.inspection_id, images);
    }

    const inspections: Inspection[] = (result.inspections ?? []).map((row) => ({
      inspection_id: row.inspection_id,
      product_id: row.product_id,
      inspected_at: row.inspected_at,
      revision: row.revision,
      weight_g: row.weight_g === '' || row.weight_g === null ? null : Number(row.weight_g),
      memo: row.memo ?? '',
      decision: row.decision === '' ? null : row.decision,
      content_version: Number(row.content_version) || 0,
      // position 순서대로 사진 주소 목록을 만듭니다.
      images: (imagesByInspection.get(row.inspection_id) ?? [])
        .sort((left, right) => Number(left.position) - Number(right.position))
        .map((image) => image.image_url),
    }));

    // 판단 기록: 내 컴퓨터 저장 때와 같은 모양으로 맞춥니다(weight_g의 빈칸은 null, notes와 change_reason의 빈칸은 빈 글).
    const records: InspectionRecord[] = (result.inspection_records ?? []).map((row) => ({
      record_id: row.record_id,
      inspection_id: row.inspection_id,
      user_id: row.user_id ?? '',
      recorded_at: row.recorded_at,
      decision: row.decision as InspectionRecord['decision'],
      weight_g: row.weight_g === '' || row.weight_g === null ? null : Number(row.weight_g),
      notes: row.notes ?? '',
      content_version: Number(row.content_version) || 0,
      change_reason: row.change_reason ?? '',
    }));
    return { inspections, records, defects: result.record_defects ?? [] };
  }

  private toGoogleInspectionRow(inspection: Inspection): Record<string, unknown> {
    return {
      inspection_id: inspection.inspection_id,
      product_id: inspection.product_id,
      inspected_at: inspection.inspected_at,
      revision: inspection.revision,
      weight_g: inspection.weight_g,
      memo: inspection.memo,
      decision: inspection.decision,
      content_version: inspection.content_version,
    };
  }
}
