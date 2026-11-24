import { BadRequestException, Injectable } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { EvidenceLinkRecord, EvidenceQueryRecord, EvidenceStatus } from './evidence.types';
import { GeminiResultStore } from './gemini-result.store';
import type { GeminiResultRecord } from './gemini-result.types';
import { GoogleWebAppClient } from './google-web-app.client';
import type { Inspection } from './inspection.types';
import { NotebookLmClient } from './notebooklm.client';
import { findPrompt } from './prompts.controller';
import { getNotebookLmMode, getStorageInfo } from './storage-mode';

const productNames: Record<string, string> = {
  'P-SILVER': '텀블러 실버',
  'P-WHITE': '텀블러 화이트',
  'P-BLACK': '텀블러 블랙',
};

// 시트 evidence_queries 탭에서 읽은 한 줄. sources는 JSON 글에서 되돌린 값입니다.
interface GoogleEvidenceQueryRecord extends Omit<EvidenceQueryRecord, 'sources'> {
  sources: unknown;
}

// NotebookLM 근거 답과 출처 대조 기록 저장 담당입니다. 검사와 같은 곳에 저장합니다.
// 내 컴퓨터: runtime/evidence-queries.json, runtime/evidence-links.json
// Google: 시트 evidence_queries, evidence_links 탭
@Injectable()
export class EvidenceStore {
  private readonly queriesPath = path.join(process.cwd(), 'runtime', 'evidence-queries.json');
  private readonly linksPath = path.join(process.cwd(), 'runtime', 'evidence-links.json');

  constructor(
    private readonly google: GoogleWebAppClient,
    private readonly geminiResults: GeminiResultStore,
    private readonly notebookLm: NotebookLmClient,
  ) {}

  // 3번 탭이 묻는 상태. 최신 판독 결과로 물은 마지막 답(query)과 그 판독 결과의 마지막 대조 기록(link)을 줍니다.
  async getStatus(inspection: Inspection): Promise<EvidenceStatus> {
    // 판독 결과와 근거 답·대조 기록은 서로 기다릴 필요가 없으니 함께 읽습니다(Google은 근거 두 탭을 한 번에 읽습니다).
    const [gemini, evidence] = await Promise.all([
      this.geminiResults.getStatus(inspection),
      this.readEvidence(inspection.inspection_id),
    ]);
    const latest = gemini.results[0];
    const mode = getNotebookLmMode();

    if (!latest) {
      return {
        mode,
        revision: inspection.revision,
        has_result: false,
        stale: false,
        query: null,
        link: null,
      };
    }

    // 시각이 같으면 나중에 저장한 줄이 마지막입니다(정렬은 순서를 유지하므로 맨 끝 줄을 씁니다).
    const queries = evidence.queries
      .filter((query) => query.draft_id === latest.result_id)
      .sort((left, right) => left.created_at.localeCompare(right.created_at));
    const links = evidence.links
      .filter((link) => link.draft_id === latest.result_id)
      .sort((left, right) => left.created_at.localeCompare(right.created_at));

    return {
      mode,
      revision: latest.revision,
      has_result: true,
      stale: gemini.stale,
      query: queries.at(-1) ?? null,
      link: links.at(-1) ?? null,
    };
  }

  // 근거 묻기. 묻지 않는 경우에는 안내 문장으로 거절하고, 물은 답은 저장해서 돌려줍니다.
  async ask(inspection: Inspection, promptName: string): Promise<EvidenceQueryRecord> {
    const mode = getNotebookLmMode();
    if (mode === 'off') {
      throw new BadRequestException(
        'NotebookLM 근거 대조가 꺼져 있습니다(NOTEBOOKLM_MODE=off). 기준 원문을 직접 읽고 판단하세요.',
      );
    }

    const gemini = await this.geminiResults.getStatus(inspection);
    const latest = gemini.results[0];
    if (!latest) {
      throw new BadRequestException('2번 탭에서 판독 결과를 먼저 준비하세요. 결과가 생기면 근거를 볼 수 있습니다.');
    }
    if (gemini.stale) {
      throw new BadRequestException('2번 탭에서 다시 판독해 주세요. 이전 결과로는 근거를 확인할 수 없습니다.');
    }

    const prompt = findPrompt(promptName, 'notebooklm');
    if (!prompt) throw new BadRequestException('근거 질문 버전을 찾을 수 없습니다.');

    // 기준 버전은 그 판독 결과의 기준 버전입니다.
    const question = this.makeQuestion(inspection, latest, prompt.text);
    const answer =
      mode === 'mock'
        ? { answer: this.makeMockAnswer(latest.revision), sources: [] as string[] }
        : await this.notebookLm.query(question);

    const record: EvidenceQueryRecord = {
      query_id: `EQ-${randomBytes(4).toString('hex')}`,
      inspection_id: inspection.inspection_id,
      draft_id: latest.result_id,
      created_at: this.koreanDateTime(),
      mode,
      revision: latest.revision,
      prompt_name: prompt.name,
      question,
      answer: answer.answer,
      sources: answer.sources,
    };
    await this.saveQuery(record);
    return record;
  }

  // 한 검사의 대조 기록(2번 탭 상태가 마지막 기록을 고를 때 씁니다)
  async readLinksFor(inspectionId: string): Promise<EvidenceLinkRecord[]> {
    return this.readLinks(inspectionId);
  }

  // 그 판독 결과(draft_id)에 붙은 기록 가운데 가장 늦은 것. 시각이 같으면 나중에 저장한 줄입니다. 없으면 null.
  lastLink(links: EvidenceLinkRecord[], draftId: string): EvidenceLinkRecord | null {
    return (
      links
        .filter((link) => link.draft_id === draftId)
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
        .at(-1) ?? null
    );
  }

  // 보고서 검토 대기인 검사 번호. 최신 판독 결과가 있는 검사 가운데 아래 셋 중 하나를 셉니다.
  // - 그 판독 결과의 대조 기록이 없음 - 마지막 대조 기록이 검토 필요 - 판독 결과가 "다시 판독 필요"
  // "다시 판독 필요"가 아니고 마지막 기록이 일치(VERIFIED_BY_USER, MOCK_USER_REVIEWED)면 빠집니다.
  async getReviewPendingIds(inspections: Inspection[]): Promise<Set<string>> {
    const [results, links] = await Promise.all([this.geminiResults.getAllResults(), this.readAllLinks()]);
    const pending = new Set<string>();

    for (const inspection of inspections) {
      const latest = results
        .filter((record) => record.inspection_id === inspection.inspection_id)
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
        .at(-1);
      if (!latest) continue;

      const link = this.lastLink(
        links.filter((record) => record.inspection_id === inspection.inspection_id),
        latest.result_id,
      );
      const matched = link?.status === 'VERIFIED_BY_USER' || link?.status === 'MOCK_USER_REVIEWED';
      if (this.geminiResults.isStale(inspection, latest) || !matched) pending.add(inspection.inspection_id);
    }
    return pending;
  }

  private async readAllLinks(): Promise<EvidenceLinkRecord[]> {
    if (getStorageInfo().storage === 'live') {
      const response = await this.google.call<{ evidence_links: EvidenceLinkRecord[] }>('read', {
        tabs: ['evidence_links'],
      });
      return response.evidence_links ?? [];
    }
    return this.readLocalList<EvidenceLinkRecord>(this.linksPath);
  }

  // 출처 대조 기록 저장. 대조한 답은 최신 판독 결과로 물은 가장 최근 답입니다.
  // 대조 결과 이름은 실제 답이면 VERIFIED_BY_USER·REVIEW_NEEDED_BY_USER, 모의 답이면 MOCK_USER_REVIEWED·MOCK_REVIEW_NEEDED입니다.
  async saveLink(
    inspection: Inspection,
    verdict: 'match' | 'review',
    memo: string,
    user: string,
  ): Promise<EvidenceLinkRecord> {
    const status = await this.getStatus(inspection);
    if (!status.query) throw new BadRequestException('근거 확인을 먼저 하세요.');

    const isMock = status.query.mode === 'mock';
    const names = {
      match: isMock ? 'MOCK_USER_REVIEWED' : 'VERIFIED_BY_USER',
      review: isMock ? 'MOCK_REVIEW_NEEDED' : 'REVIEW_NEEDED_BY_USER',
    };
    const record: EvidenceLinkRecord = {
      link_id: `EL-${randomBytes(4).toString('hex')}`,
      query_id: status.query.query_id,
      inspection_id: inspection.inspection_id,
      draft_id: status.query.draft_id,
      status: names[verdict],
      memo,
      user,
      created_at: this.koreanDateTime(),
    };
    await this.saveLinkRecord(record);
    return record;
  }

  private async saveLinkRecord(record: EvidenceLinkRecord): Promise<void> {
    if (getStorageInfo().storage === 'live') {
      const result = await this.google.call<{ saved: number }>('saveEvidenceLink', { record });
      if (result.saved !== 1) throw new Error('대조 기록을 저장하지 못했습니다.');
      return;
    }

    const records = this.readLocalList<EvidenceLinkRecord>(this.linksPath);
    records.push(record);
    this.writeLocalList(this.linksPath, records);
  }

  // 질문 글: 안전 문구, [근거 질문], 근거 질문 원문, [검사 정보], 검사 정보, 조회 줄을 빈 줄 하나씩 두고 잇습니다.
  private makeQuestion(inspection: Inspection, draft: GeminiResultRecord, promptText: string): string {
    const { safety, lookup } = this.readFixedText();
    const product = productNames[inspection.product_id];
    const productText = product ? `${product} (${inspection.product_id})` : '제품 미지정';
    const weightText = inspection.weight_g === null ? '미측정' : `${inspection.weight_g}g`;
    const info = `제품: ${productText} / 중량: ${weightText} / 적용 검사기준 버전: ${draft.revision}`;

    return [
      safety,
      '[근거 질문]',
      promptText.replaceAll('\r\n', '\n').trim(),
      '[검사 정보]',
      info,
      lookup.replaceAll('Rev.A', draft.revision),
    ].join('\n\n');
  }

  // docs/guide/files/reference/notebooklm-fixed-text.md에서 이름표("안전 문구:", "조회 줄:") 뒤의 글을 읽습니다.
  private readFixedText(): { safety: string; lookup: string } {
    const filePath = path.join(process.cwd(), 'docs', 'guide', 'files', 'reference', 'notebooklm-fixed-text.md');
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    const read = (label: string): string => {
      const line = lines.find((item) => item.startsWith(label));
      if (!line) throw new Error('NotebookLM 질문에 붙일 글을 찾을 수 없습니다.');
      return line.slice(label.length).trim();
    };
    return { safety: read('안전 문구:'), lookup: read('조회 줄:') };
  }

  // 모의 답: 그 기준 버전 원문의 외관 기준(## 2. 외관 기준) 첫 문장을 따옵니다.
  private makeMockAnswer(revision: 'Rev.A' | 'Rev.B'): string {
    const text = readFileSync(path.join(process.cwd(), 'standards', `notebooklm-${revision}.md`), 'utf8');
    const section = /## 2\. 외관 기준\s+([\s\S]*?)(?:\n## |$)/.exec(text)?.[1] ?? '';
    const sentence = /^[^.]*\./.exec(section.trim())?.[0] ?? section.trim().split(/\r?\n/)[0];
    return `${revision} 표준서 원문: "${sentence}" (출하 승인 없음, 담당자 대조 확인 필요)`;
  }

  // 한 검사의 근거 답과 대조 기록. Google이면 두 탭을 read 한 번으로 읽고, read는 칸의 글을 그대로 주므로 sources는 목록으로 되돌립니다.
  private async readEvidence(
    inspectionId: string,
  ): Promise<{ queries: EvidenceQueryRecord[]; links: EvidenceLinkRecord[] }> {
    if (getStorageInfo().storage === 'live') {
      const response = await this.google.call<{
        evidence_queries: GoogleEvidenceQueryRecord[];
        evidence_links: EvidenceLinkRecord[];
      }>('read', { tabs: ['evidence_queries', 'evidence_links'] });
      return {
        queries: (response.evidence_queries ?? [])
          .filter((record) => record.inspection_id === inspectionId)
          .map((record) => ({ ...record, sources: this.parseSources(record.sources) })),
        links: (response.evidence_links ?? []).filter((record) => record.inspection_id === inspectionId),
      };
    }
    return {
      queries: await this.readQueries(inspectionId),
      links: await this.readLinks(inspectionId),
    };
  }

  private parseSources(value: unknown): string[] {
    let parsed = value;
    if (typeof value === 'string') {
      try {
        parsed = JSON.parse(value);
      } catch {
        return [];
      }
    }
    return Array.isArray(parsed) ? parsed.filter((source): source is string => typeof source === 'string') : [];
  }

  private async readQueries(inspectionId: string): Promise<EvidenceQueryRecord[]> {
    if (getStorageInfo().storage === 'live') {
      const response = await this.google.call<{ queries: GoogleEvidenceQueryRecord[] }>('listEvidenceQueries', {
        inspection_id: inspectionId,
      });
      return (response.queries ?? []).map((record) => ({
        ...record,
        sources: Array.isArray(record.sources)
          ? record.sources.filter((source): source is string => typeof source === 'string')
          : [],
      }));
    }
    return this.readLocalList<EvidenceQueryRecord>(this.queriesPath).filter(
      (record) => record.inspection_id === inspectionId,
    );
  }

  private async readLinks(inspectionId: string): Promise<EvidenceLinkRecord[]> {
    if (getStorageInfo().storage === 'live') {
      const response = await this.google.call<{ links: EvidenceLinkRecord[] }>('listEvidenceLinks', {
        inspection_id: inspectionId,
      });
      return response.links ?? [];
    }
    return this.readLocalList<EvidenceLinkRecord>(this.linksPath).filter(
      (record) => record.inspection_id === inspectionId,
    );
  }

  private async saveQuery(record: EvidenceQueryRecord): Promise<void> {
    if (getStorageInfo().storage === 'live') {
      // 시트에는 sources를 JSON 글로 적습니다.
      const result = await this.google.call<{ saved: number }>('saveEvidenceQuery', {
        record: { ...record, sources: JSON.stringify(record.sources) },
      });
      if (result.saved !== 1) throw new Error('근거 답을 저장하지 못했습니다.');
      return;
    }

    const records = this.readLocalList<EvidenceQueryRecord>(this.queriesPath);
    records.push(record);
    this.writeLocalList(this.queriesPath, records);
  }

  private readLocalList<T>(filePath: string): T[] {
    if (!existsSync(filePath)) return [];
    const value: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private writeLocalList(filePath: string, records: unknown[]): void {
    mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
    renameSync(temporaryPath, filePath);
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
}
