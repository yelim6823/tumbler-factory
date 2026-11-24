// 저장 방식(STORAGE_MODE)과 판독 방식(GEMINI_MODE)은 .env로 고르고, 이 파일 한 곳에서만 정합니다.
// STORAGE_MODE — live: Google 시트·드라이브, 그 밖의 값이나 값이 없으면: 내 컴퓨터(mock)
// GEMINI_MODE — off: 판독 끄기, mock: 연습용 판독, live: 실제 Gemini 판독
export type StorageMode = 'mock' | 'live';
export type GeminiMode = 'off' | 'mock' | 'live';

export interface StorageInfo {
  storage: StorageMode;
  label: string;
}

export interface OperationsInfo extends StorageInfo {
  gemini_mode: GeminiMode;
  gemini_label: string;
}

export function getStorageInfo(): StorageInfo {
  if (process.env.STORAGE_MODE === 'live') {
    return { storage: 'live', label: 'Google 시트·드라이브(live)' };
  }

  return { storage: 'mock', label: '내 컴퓨터(mock)' };
}

// GEMINI_MODE가 없으면 STORAGE_MODE=live일 때 live, 그 밖에는 off로 봅니다.
export function getGeminiInfo(): Pick<OperationsInfo, 'gemini_mode' | 'gemini_label'> {
  const storage = getStorageInfo().storage;
  const configuredMode = process.env.GEMINI_MODE;
  const mode: GeminiMode = configuredMode
    ? (configuredMode as GeminiMode)
    : storage === 'live'
      ? 'live'
      : 'off';
  const labels: Record<GeminiMode, string> = {
    off: '꺼짐(off)',
    mock: '연습용(mock)',
    live: '실제 Gemini(live)',
  };

  return { gemini_mode: mode, gemini_label: labels[mode] };
}

// 맞지 않는 조합이면 서버를 켜지 않고 고칠 방법을 한 줄로 알려 줍니다.
export function validateGeminiMode(): void {
  const storage = getStorageInfo().storage;
  const mode = process.env.GEMINI_MODE;
  const resolvedMode = mode || (storage === 'live' ? 'live' : 'off');
  const validModes = ['off', 'mock', 'live'];
  const compatible =
    resolvedMode === 'off' ||
    (storage === 'mock' && resolvedMode === 'mock') ||
    (storage === 'live' && resolvedMode === 'live');

  if (!validModes.includes(resolvedMode) || !compatible) {
    throw new Error(
      'GEMINI_MODE 설정을 확인하세요. STORAGE_MODE=mock에는 off 또는 mock, STORAGE_MODE=live에는 off 또는 live를 사용할 수 있습니다.',
    );
  }
}

export function getOperationsInfo(): OperationsInfo {
  return { ...getStorageInfo(), ...getGeminiInfo() };
}

// NotebookLM 근거 대조 스위치(NOTEBOOKLM_MODE)는 서버를 켤 때 한 번 읽습니다.
// off: 꺼짐, mock: 모의 응답, live: 실제 질의
export type NotebookLmMode = 'off' | 'mock' | 'live';

const notebookLmModes: NotebookLmMode[] = ['off', 'mock', 'live'];

// NOTEBOOKLM_MODE 줄이 없으면 STORAGE_MODE=mock일 때 mock, STORAGE_MODE=live일 때 off로 봅니다.
export function getNotebookLmMode(): NotebookLmMode {
  const configuredMode = process.env.NOTEBOOKLM_MODE;
  if (configuredMode) return configuredMode as NotebookLmMode;
  return getStorageInfo().storage === 'live' ? 'off' : 'mock';
}

// 맞지 않는 값이면 서버를 켜지 않고 고칠 방법을 한 줄로 알려 줍니다.
export function validateNotebookLmMode(): void {
  const storage = getStorageInfo().storage;
  const mode = getNotebookLmMode();

  if (!notebookLmModes.includes(mode)) {
    throw new Error('NOTEBOOKLM_MODE 설정을 확인하세요. off, mock, live 중 하나를 적어 주세요.');
  }

  if (storage === 'live' && mode === 'mock') {
    throw new Error(
      'NOTEBOOKLM_MODE 설정을 확인하세요. STORAGE_MODE=live에서는 mock을 쓸 수 없습니다. off 또는 live로 바꿔 주세요.',
    );
  }
}

// 서버 창에 보여 주는 "연동 상태" 한 줄입니다.
export function getIntegrationStatusLine(): string {
  const storage = getStorageInfo().storage;
  const gemini = getGeminiInfo().gemini_mode;
  const notebookLm = getNotebookLmMode();
  const storageMeaning: Record<StorageMode, string> = { mock: '로컬 파일', live: 'GAS 웹앱' };
  const geminiMeaning: Record<GeminiMode, string> = {
    off: '사람이 직접 판정',
    mock: '모의 초안',
    live: 'GAS에서 OnePort로 Gemini 호출',
  };
  const notebookLmMeaning: Record<NotebookLmMode, string> = {
    off: '근거 대조 꺼짐',
    mock: '모의 응답',
    live: '실제 질의',
  };

  return `연동 상태: 저장소=${storage}(${storageMeaning[storage]}) · Gemini=${gemini}(${geminiMeaning[gemini]}) · NotebookLM=${notebookLm}(${notebookLmMeaning[notebookLm]})`;
}
