// NotebookLM 근거 답과 출처 대조 기록의 모양입니다(5회차 문서 "근거 답과 대조 기록 저장").
export interface EvidenceQueryRecord {
  query_id: string;
  inspection_id: string;
  // 판독 결과 번호(GeminiResultRecord.result_id)
  draft_id: string;
  created_at: string;
  mode: 'mock' | 'live';
  revision: 'Rev.A' | 'Rev.B';
  prompt_name: string;
  question: string;
  answer: string;
  sources: string[];
}

export interface EvidenceLinkRecord {
  link_id: string;
  query_id: string;
  inspection_id: string;
  draft_id: string;
  status: string;
  memo: string;
  user: string;
  created_at: string;
}

// 3번 탭이 묻는 상태(GET /api/inspections/(검사번호)/evidence)
export interface EvidenceStatus {
  mode: 'off' | 'mock' | 'live';
  revision: 'Rev.A' | 'Rev.B';
  has_result: boolean;
  stale: boolean;
  query: EvidenceQueryRecord | null;
  link: EvidenceLinkRecord | null;
}
