// 서버와 Apps Script가 함께 쓰는 코드입니다(6항목 이름과 Gemini 답의 통과 검사).
// Apps Script 문법으로 쓰고, module이 있을 때(서버에서 읽을 때)만 module.exports로 내보냅니다.
// npm.cmd run gas:push가 이 파일을 gas 폴더로 복사한 뒤 올립니다.
var GEMINI_RESULT_FIELDS = [
  '판정',
  '불량유형',
  '관찰·수치 근거',
  '적용 기준과 출처',
  '권고 조치',
  '사람 승인 필요 여부',
];

// 6항목이 모두 문자열이고 판정이 OK·NG·HOLD 중 하나면 6항목만 남겨 돌려줍니다. 아니면 null입니다.
function normalizeGeminiResult(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const result = {};
  for (let index = 0; index < GEMINI_RESULT_FIELDS.length; index += 1) {
    const field = GEMINI_RESULT_FIELDS[index];
    if (typeof value[field] !== 'string') return null;
    result[field] = value[field];
  }

  if (!['OK', 'NG', 'HOLD'].includes(result['판정'])) return null;
  return result;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { GEMINI_RESULT_FIELDS, normalizeGeminiResult };
}
