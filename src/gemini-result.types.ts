import type { GeminiMode } from './storage-mode';

// 판독 결과 6항목입니다. 키는 한글 항목 이름을 그대로 씁니다.
export interface GeminiResultFields {
  판정: 'OK' | 'NG' | 'HOLD';
  불량유형: string;
  '관찰·수치 근거': string;
  '적용 기준과 출처': string;
  '권고 조치': string;
  '사람 승인 필요 여부': string;
}

// 판독 결과 한 건. 판독할 때의 제품·중량·사진 목록과 기준·지시문을 함께 남깁니다.
export interface GeminiResultRecord {
  result_id: string;
  inspection_id: string;
  created_at: string;
  mode: 'mock' | 'live';
  revision: 'Rev.A' | 'Rev.B';
  instruction_name: string;
  instruction_text: string;
  product_id: string;
  weight_g: number | null;
  images: string[];
  result: GeminiResultFields;
}

export type GeminiRunState = 'idle' | 'running' | 'failed';

// 2번 탭이 묻는 상태(GET /api/inspections/(검사번호)/gemini)
export interface GeminiRunStatus {
  mode: GeminiMode;
  state: GeminiRunState;
  error?: string;
  results: GeminiResultRecord[];
  stale: boolean;
}
