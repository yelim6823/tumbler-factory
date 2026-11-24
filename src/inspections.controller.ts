import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  defectNames,
  type Inspection,
  type InspectionRecord,
  type InspectionRecordWithDefects,
  type InspectionWithDefects,
} from './inspection.types';
import { InspectionStore, type PreparedPhoto } from './inspection.store';
import { EvidenceStore } from './evidence.store';
import { GeminiResultStore } from './gemini-result.store';
import { findPrompt } from './prompts.controller';
import { getGeminiInfo } from './storage-mode';

const productIds = new Set(['P-SILVER', 'P-WHITE', 'P-BLACK']);
const dateTimePattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

interface CreateInspectionBody {
  product_id?: unknown;
  inspected_at?: unknown;
  revision?: unknown;
  weight_g?: unknown;
  memo?: unknown;
  images?: unknown;
}

interface StartGeminiBody {
  revision?: unknown;
  prompt?: unknown;
}

// 화면 요청을 받는 곳입니다. 읽고 쓰는 일은 저장 담당(InspectionStore, GeminiResultStore)만 부릅니다.
@Controller('api/inspections')
export class InspectionsController {
  constructor(
    private readonly store: InspectionStore,
    private readonly geminiResults: GeminiResultStore,
    private readonly evidence: EvidenceStore,
  ) {}

  // 검사 목록(검사일시가 늦은 것부터). date·decision·review로 거를 수 있습니다.
  @Get()
  async getMany(
    @Query('date') date?: string,
    @Query('decision') decision?: string,
    @Query('review') review?: string,
  ): Promise<Inspection[]> {
    // 판정·메모는 마지막 판단을 따릅니다(판단이 없으면 지금까지처럼). 거르기도 그 판정으로 합니다.
    let inspections = await this.store.getAllJudged();
    if (date) inspections = inspections.filter((item) => item.inspected_at.slice(0, 10) === date);
    if (decision) inspections = inspections.filter((item) => item.decision === decision);
    // 보고서 검토 대기: 최신 판독 결과가 있고 대조 기록이 없거나 검토 필요이거나 다시 판독이 필요한 검사만 남깁니다.
    if (review === 'pending') {
      const pendingIds = await this.evidence.getReviewPendingIds(inspections);
      inspections = inspections.filter((item) => pendingIds.has(item.inspection_id));
    }
    return inspections.sort((a, b) => b.inspected_at.localeCompare(a.inspected_at));
  }

  // 검사 등록: 입력 검사를 모두 마친 뒤에만 저장 담당에게 사진과 기록을 넘깁니다.
  @Post()
  async create(@Body() body: CreateInspectionBody): Promise<Inspection> {
    if (!Array.isArray(body?.images) || body.images.length === 0) {
      throw new BadRequestException('사진을 골라 주세요.');
    }
    if (typeof body.product_id !== 'string' || !productIds.has(body.product_id)) {
      throw new BadRequestException('제품을 확인하세요.');
    }
    if (typeof body.inspected_at !== 'string' || !dateTimePattern.test(body.inspected_at)) {
      throw new BadRequestException('검사일시를 확인하세요.');
    }
    if (body.revision !== 'Rev.A' && body.revision !== 'Rev.B') {
      throw new BadRequestException('검사기준을 확인하세요.');
    }
    const weight = this.readWeight(body.weight_g);
    if (typeof body.memo !== 'string' && body.memo !== undefined) {
      throw new BadRequestException('메모를 확인하세요.');
    }
    const photos = body.images.map((image) => this.readImage(image));

    const inspection: Inspection = {
      inspection_id: `INSP-${this.koreanDate()}-${randomBytes(4).toString('hex')}`,
      product_id: body.product_id,
      inspected_at: body.inspected_at,
      revision: body.revision,
      weight_g: weight,
      memo: typeof body.memo === 'string' ? body.memo : '',
      decision: null,
      content_version: 0,
      images: [],
    };
    return this.store.register(inspection, photos);
  }

  // 검사 한 건 조회: 판정·메모·불량(defects)은 마지막 판단을 따릅니다.
  @Get(':inspectionId')
  async getOne(@Param('inspectionId') inspectionId: string): Promise<InspectionWithDefects> {
    const inspection = await this.store.findJudged(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');
    return inspection;
  }

  // 제품·검사일시·중량 고치기: 보낸 항목만 바꾸고 content_version을 1 올립니다.
  @Patch(':inspectionId')
  async update(
    @Param('inspectionId') inspectionId: string,
    @Body() body: Partial<Pick<Inspection, 'product_id' | 'inspected_at' | 'weight_g'>>,
  ): Promise<Inspection> {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');

    if (body.product_id !== undefined) {
      if (typeof body.product_id !== 'string' || !productIds.has(body.product_id)) {
        throw new BadRequestException('제품을 확인하세요.');
      }
      inspection.product_id = body.product_id;
    }
    if (body.inspected_at !== undefined) {
      if (typeof body.inspected_at !== 'string' || !dateTimePattern.test(body.inspected_at)) {
        throw new BadRequestException('검사일시를 확인하세요.');
      }
      inspection.inspected_at = body.inspected_at;
    }
    if (body.weight_g !== undefined) {
      inspection.weight_g = this.readWeight(body.weight_g);
      if (inspection.weight_g !== null && inspection.weight_g < 0) {
        throw new BadRequestException('중량은 0 이상의 숫자로 적어 주세요.');
      }
    }
    inspection.content_version += 1;
    await this.store.update(inspection);
    // 저장은 고친 검사 줄 그대로 하고, 답은 다른 곳과 같이 마지막 판단대로 보여 줍니다.
    return (await this.store.findJudged(inspectionId)) ?? inspection;
  }

  // 판독 시작. 기다리지 않고 바로 상태를 답합니다. 빼면 검사기준은 등록 때 고른 것, 지시문은 v3입니다.
  @Post(':inspectionId/gemini')
  async startGemini(
    @Param('inspectionId') inspectionId: string,
    @Body() body: StartGeminiBody,
  ) {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');

    const mode = getGeminiInfo().gemini_mode;
    if (mode === 'off') throw new BadRequestException('Gemini 판독이 꺼져 있습니다.');

    const revision = body?.revision === undefined ? inspection.revision : body.revision;
    if (revision !== 'Rev.A' && revision !== 'Rev.B') {
      throw new BadRequestException('검사기준을 확인하세요.');
    }
    const promptName = body?.prompt === undefined ? 'v3' : body.prompt;
    if (typeof promptName !== 'string') {
      throw new BadRequestException('지시문 버전을 확인하세요.');
    }
    const prompt = findPrompt(promptName);
    if (!prompt) throw new BadRequestException('지시문 버전을 찾을 수 없습니다.');

    // 실제 판독은 바로 "판독 중"으로 답하므로 결과가 없어 link는 null입니다.
    if (mode === 'live') {
      const status = await this.geminiResults.startLive(inspection, revision, prompt.name, prompt.text);
      return { ...status, link: null };
    }
    const status = await this.geminiResults.startMock(inspection, revision, prompt.name, prompt.text);
    const links = status.results[0] ? await this.evidence.readLinksFor(inspection.inspection_id) : [];
    return { ...status, link: status.results[0] ? this.evidence.lastLink(links, status.results[0].result_id) : null };
  }

  // 2번 탭이 묻는 판독 상태와 결과. link는 최신 판독 결과의 마지막 대조 기록(없으면 null)입니다.
  @Get(':inspectionId/gemini')
  async getGeminiStatus(@Param('inspectionId') inspectionId: string) {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');
    const [status, links] = await Promise.all([
      this.geminiResults.getStatus(inspection),
      this.evidence.readLinksFor(inspection.inspection_id),
    ]);
    const latest = status.results[0];
    return { ...status, link: latest ? this.evidence.lastLink(links, latest.result_id) : null };
  }

  // 근거 묻기: 고른 근거 질문 이름(빼면 v3)으로 NotebookLM에 묻고, 저장한 근거 답 한 건을 답합니다.
  @Post(':inspectionId/evidence')
  async askEvidence(
    @Param('inspectionId') inspectionId: string,
    @Body() body: { prompt?: unknown },
  ) {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');

    const promptName = body?.prompt === undefined ? 'v3' : body.prompt;
    if (typeof promptName !== 'string') {
      throw new BadRequestException('근거 질문 버전을 확인하세요.');
    }
    return this.evidence.ask(inspection, promptName);
  }

  // 변경 이력: 판단을 최신부터 보여 줍니다(기록 버전이 큰 것이 먼저, 같으면 나중에 저장한 것이 먼저). 판단이 없으면 [].
  @Get(':inspectionId/records')
  async getRecords(@Param('inspectionId') inspectionId: string): Promise<InspectionRecordWithDefects[]> {
    const records = await this.store.getRecords(inspectionId);
    if (!records) throw new NotFoundException('검사를 찾을 수 없습니다.');
    return records;
  }

  // 내 판단 저장. 지우거나 덮어쓰지 않고 저장할 때마다 한 줄씩 쌓고, 그 검사의 기록 버전을 1 올립니다.
  // 화면은 중량을 보내지 않으므로 서버가 그 검사의 지금 중량을 그대로 채워 저장합니다.
  @Post(':inspectionId/records')
  async saveRecord(
    @Param('inspectionId') inspectionId: string,
    @Body() body: { decision?: unknown; defects?: unknown; memo?: unknown; change_reason?: unknown },
    @Req() request: Request,
  ): Promise<InspectionRecordWithDefects> {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');

    // 저장 거절 조건: 저장하지 않고 이유를 한국어 한 문장으로 알립니다.
    const decision = body?.decision;
    if (decision !== 'OK' && decision !== 'NG' && decision !== 'HOLD') {
      throw new BadRequestException('판정을 골라 주세요.');
    }
    const changeReason = typeof body.change_reason === 'string' ? body.change_reason.trim() : '';
    if (changeReason === '') throw new BadRequestException('변경 사유를 적어 주세요.');
    if (inspection.weight_g === null && decision === 'OK') {
      throw new BadRequestException('중량이 없는 검사는 정상(OK)으로 저장할 수 없습니다.');
    }

    // 불량은 D01~D04에서 0~4개를 고릅니다(같은 코드는 한 번만).
    const defectsValue = body.defects === undefined ? [] : body.defects;
    if (
      !Array.isArray(defectsValue) ||
      defectsValue.some((code) => typeof code !== 'string' || !(code in defectNames))
    ) {
      throw new BadRequestException('불량 항목을 확인하세요.');
    }
    const defectCodes = [...new Set(defectsValue as string[])];
    if (body.memo !== undefined && typeof body.memo !== 'string') {
      throw new BadRequestException('조치 메모를 확인하세요.');
    }

    const record: InspectionRecord = {
      record_id: `REC-${randomBytes(4).toString('hex')}`,
      inspection_id: inspection.inspection_id,
      user_id: request.session.user?.username ?? '',
      recorded_at: this.koreanDateTime(),
      decision,
      weight_g: inspection.weight_g,
      notes: typeof body.memo === 'string' ? body.memo : '',
      content_version: inspection.content_version + 1,
      change_reason: changeReason,
    };
    await this.store.saveRecord(inspection, record, defectCodes);
    return {
      ...record,
      defects: defectCodes.map((defect_code) => ({ defect_code, defect_name: defectNames[defect_code] })),
    };
  }

  // 출처 대조 기록 저장. verdict는 match(일치) 또는 review(검토 필요)입니다.
  @Post(':inspectionId/evidence-link')
  async saveEvidenceLink(
    @Param('inspectionId') inspectionId: string,
    @Body() body: { verdict?: unknown; memo?: unknown },
    @Req() request: Request,
  ) {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');

    if (body?.verdict !== 'match' && body?.verdict !== 'review') {
      throw new BadRequestException('대조 결과를 확인하세요.');
    }
    if (body.memo !== undefined && typeof body.memo !== 'string') {
      throw new BadRequestException('메모를 확인하세요.');
    }
    const user = request.session.user?.username ?? '';
    return this.evidence.saveLink(inspection, body.verdict, body.memo ?? '', user);
  }

  // 3번 탭이 묻는 근거 상태
  @Get(':inspectionId/evidence')
  async getEvidenceStatus(@Param('inspectionId') inspectionId: string) {
    const inspection = await this.store.find(inspectionId);
    if (!inspection) throw new NotFoundException('검사를 찾을 수 없습니다.');
    return this.evidence.getStatus(inspection);
  }

  private readWeight(value: unknown): number | null {
    if (value === null || value === '' || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new BadRequestException('중량을 확인하세요.');
    }
    return value;
  }

  // data 주소(data:image/...;base64,...) 사진을 이름·형식·base64 글로 나눕니다. 파일 이름은 겹치지 않게 정합니다.
  private readImage(value: unknown): PreparedPhoto {
    if (typeof value !== 'string') throw new BadRequestException('사진을 확인하세요.');
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(value);
    if (!match) throw new BadRequestException('사진을 확인하세요.');

    const extension = match[1].split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    return {
      name: `${randomUUID()}.${extension}`,
      mimeType: match[1],
      base64: match[2],
    };
  }

  // 한국 시각 "YYYY-MM-DD HH:MM:SS"
  private koreanDateTime(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
  }

  // 한국 시각 기준 오늘 날짜(YYYYMMDD)
  private koreanDate(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()).replaceAll('-', '');
  }
}
