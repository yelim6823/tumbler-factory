import { Controller, Get, Query } from '@nestjs/common';
import { EvidenceStore } from './evidence.store';
import { InspectionStore } from './inspection.store';

// 하루 현황: 그 날짜의 검사 건수, NG 건수, HOLD 건수, 보고서 검토 대기 건수를 셉니다.
@Controller('api/home')
export class HomeController {
  constructor(
    private readonly store: InspectionStore,
    private readonly evidence: EvidenceStore,
  ) {}

  @Get()
  async getHome(@Query('date') requestedDate?: string): Promise<{
    date: string;
    total: number;
    ng: number;
    hold: number;
    review_pending: number;
  }> {
    // 두 저장 방식 모두 같은 계산 코드를 씁니다(읽기만 저장 담당이 맡습니다).
    // NG·HOLD 숫자와 카드 판정은 마지막 판단을 따릅니다(판단이 없으면 지금까지처럼).
    const inspections = await this.store.getAllJudged();
    // 날짜를 비우면 가장 최근 검사일을 씁니다. 기록이 없으면 날짜는 빈 글입니다.
    const mostRecent = inspections
      .map((inspection) => inspection.inspected_at.slice(0, 10))
      .sort((a, b) => b.localeCompare(a))[0] ?? '';
    const date = inspections.length === 0 ? '' : requestedDate || mostRecent;
    const dailyInspections = date
      ? inspections.filter((inspection) => inspection.inspected_at.slice(0, 10) === date)
      : [];
    // 보고서 검토 대기: 최신 판독 결과가 있고 대조 기록이 없거나 검토 필요이거나 다시 판독이 필요한 검사
    const pendingIds = await this.evidence.getReviewPendingIds(dailyInspections);

    return {
      date,
      total: dailyInspections.length,
      ng: dailyInspections.filter((inspection) => inspection.decision === 'NG').length,
      hold: dailyInspections.filter((inspection) => inspection.decision === 'HOLD').length,
      review_pending: dailyInspections.filter((inspection) => pendingIds.has(inspection.inspection_id)).length,
    };
  }
}
