export type InspectionDecision = 'OK' | 'NG' | 'HOLD' | null;

// 검사 한 건의 모양입니다. 저장 파일에도 이 모양으로 들어갑니다.
export interface Inspection {
  inspection_id: string;
  product_id: string;
  inspected_at: string;
  revision: 'Rev.A' | 'Rev.B';
  weight_g: number | null;
  memo: string;
  decision: InspectionDecision;
  content_version: number;
  images: string[];
}

// 내 판단 한 건(6회차 문서 "판단 한 건"). 판단은 지우거나 덮어쓰지 않고 저장할 때마다 한 줄씩 쌓습니다.
export interface InspectionRecord {
  record_id: string;
  inspection_id: string;
  user_id: string;
  recorded_at: string;
  decision: 'OK' | 'NG' | 'HOLD';
  // 저장할 때 서버가 복사해 둔 그 검사의 지금 중량(사본)
  weight_g: number | null;
  notes: string;
  content_version: number;
  change_reason: string;
}

// 기록별 불량: 고른 불량 하나에 한 줄
export interface RecordDefect {
  record_id: string;
  defect_code: string;
}

// 불량 목록은 네 가지로 정해져 있습니다.
export const defectNames: Record<string, string> = {
  D01: '스크래치',
  D02: '찍힘',
  D03: '라벨 오류',
  D04: '뚜껑 조립 오류',
};

// 화면이 받는 판단 한 건: 판단에 그 판단에서 고른 불량을 붙인 것
export interface InspectionRecordWithDefects extends InspectionRecord {
  defects: Array<{ defect_code: string; defect_name: string }>;
}

// 검사 상세의 답: 검사 한 건에 마지막 판단에서 고른 불량(defects)을 붙인 것. 판단이 없으면 defects는 빈 목록입니다.
export interface InspectionWithDefects extends Inspection {
  defects: Array<{ defect_code: string; defect_name: string }>;
}

// 내 컴퓨터 저장 파일(runtime/local-state.json)의 모양. 예전 파일에 판단 목록이 없어도 열 수 있게 둘은 없어도 됩니다.
export interface LocalState {
  inspections: Inspection[];
  inspection_records?: InspectionRecord[];
  record_defects?: RecordDefect[];
}
