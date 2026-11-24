// Apps Script 코드(Google에서 돌아가는 코드)입니다.
// Google에서 돌아가므로 Node.js용 모듈 불러오기·내보내기와 환경 변수를 쓰지 않습니다.

// 브라우저로 웹앱 주소를 열 때(권한 승인 뒤) 보이는 글입니다.
function doGet() {
  return ContentService.createTextOutput('권한 승인이 끝났습니다. 이 창을 닫고 터미널로 돌아가세요.');
}

// 서버의 요청입니다. 본문은 {"action": "일 이름", ...그 일에 쓰는 값} 모양의 JSON입니다.
// 답은 늘 JSON입니다. 성공은 {"ok": true, "data": 결과}, 실패는 {"ok": false, "error": "한국어 문장"}입니다.
function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents);
    let data;
    if (request.action === 'setup') {
      data = setupStorage();
    } else {
      // setup 말고 다른 일은 먼저 시트와 사진 폴더가 있는지 확인합니다.
      const spreadsheet = getConfiguredSpreadsheet();
      if (request.action === 'read') data = readSheets(spreadsheet, request.tabs);
      else if (request.action === 'append') data = appendRows(spreadsheet, request.rows);
      else if (request.action === 'update') data = updateRow(spreadsheet, request);
      else if (request.action === 'savePhoto') data = savePhoto(request);
      else if (request.action === 'getPhoto') data = getPhoto(request.id);
      else if (request.action === 'saveGeminiResult') data = saveGeminiResult(spreadsheet, request.record);
      else if (request.action === 'listGeminiResults') data = listGeminiResults(spreadsheet, request.inspection_id);
      else if (request.action === 'saveEvidenceQuery') data = saveEvidenceQuery(spreadsheet, request.record);
      else if (request.action === 'listEvidenceQueries') data = listEvidenceQueries(spreadsheet, request.inspection_id);
      else if (request.action === 'saveEvidenceLink') data = saveEvidenceLink(spreadsheet, request.record);
      else if (request.action === 'listEvidenceLinks') data = listEvidenceLinks(spreadsheet, request.inspection_id);
      else if (request.action === 'saveInspectionRecord') data = saveInspectionRecord(spreadsheet, request);
      else if (request.action === 'listInspectionRecords') data = listInspectionRecords(spreadsheet, request.inspection_id);
      else if (request.action === 'runGemini') data = runGemini(request);
      else if (request.action === 'setOnePortKey') data = setOnePortKey(request.key);
      else throw new Error('지원하지 않는 일입니다.');
    }
    return jsonOutput({ ok: true, data: data });
  } catch (error) {
    // 안내 문장(userMessage)이 있으면 그대로, 예상 못 한 오류는 한 줄로 답합니다.
    const message = error && error.userMessage
      ? error.userMessage
      : '알 수 없는 오류가 났습니다.';
    return jsonOutput({ ok: false, error: message });
  }
}

// ---- setup: 시트와 사진 폴더 만들기 ----

function setupStorage() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheet = getOrCreateSpreadsheet(properties);
  const folder = getOrCreatePhotoFolder(properties);

  ensureSheetHeaders(spreadsheet, 'inspections', [
    'inspection_id',
    'product_id',
    'inspected_at',
    'revision',
    'weight_g',
    'memo',
    'decision',
    'content_version',
  ]);
  ensureSheetHeaders(spreadsheet, 'images', ['inspection_id', 'position', 'image_url']);
  // 판독 결과 한 건에 한 줄(images와 result 칸에는 JSON 글을 적습니다)
  ensureSheetHeaders(spreadsheet, 'gemini_results', [
    'result_id',
    'inspection_id',
    'created_at',
    'mode',
    'revision',
    'instruction_name',
    'instruction_text',
    'product_id',
    'weight_g',
    'images',
    'result',
  ]);
  // NotebookLM 근거 답 한 건에 한 줄(sources 칸에는 JSON 글을 적습니다)
  ensureSheetHeaders(spreadsheet, 'evidence_queries', [
    'query_id',
    'inspection_id',
    'draft_id',
    'created_at',
    'mode',
    'revision',
    'prompt_name',
    'question',
    'answer',
    'sources',
  ]);
  // 출처 대조 기록 한 건에 한 줄
  ensureSheetHeaders(spreadsheet, 'evidence_links', [
    'link_id',
    'query_id',
    'inspection_id',
    'draft_id',
    'status',
    'memo',
    'user',
    'created_at',
  ]);
  // 내 판단 한 건에 한 줄
  ensureSheetHeaders(spreadsheet, 'inspection_records', [
    'record_id',
    'inspection_id',
    'user_id',
    'recorded_at',
    'decision',
    'weight_g',
    'notes',
    'content_version',
    'change_reason',
  ]);
  // 판단에서 고른 불량 하나에 한 줄
  ensureSheetHeaders(spreadsheet, 'record_defects', ['record_id', 'defect_code']);
  removeEmptyDefaultSheet(spreadsheet);

  return { sheetUrl: spreadsheet.getUrl(), folderUrl: folder.getUrl() };
}

// 기억해 둔 ID의 시트가 남아 있으면 그것을 쓰고, 없으면 새로 만듭니다(같은 이름을 찾아 고르지 않습니다).
function getOrCreateSpreadsheet(properties) {
  const rememberedId = properties.getProperty('SHEET_ID');
  if (rememberedId) {
    try {
      return SpreadsheetApp.openById(rememberedId);
    } catch (error) {
      // 기억해 둔 시트가 없어졌으면 새로 만듭니다.
    }
  }

  const spreadsheet = SpreadsheetApp.create('텀블러 공장 품질관리 데이터베이스');
  properties.setProperty('SHEET_ID', spreadsheet.getId());
  return spreadsheet;
}

function getOrCreatePhotoFolder(properties) {
  const rememberedId = properties.getProperty('FOLDER_ID');
  if (rememberedId) {
    try {
      return DriveApp.getFolderById(rememberedId);
    } catch (error) {
      // 기억해 둔 폴더가 없어졌으면 새로 만듭니다.
    }
  }

  const folder = DriveApp.createFolder('텀블러 공장 품질검사 사진');
  properties.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

// 탭이 없으면 만들고, 1행에 빠진 머리글 칸을 끝에 더합니다.
function ensureSheetHeaders(spreadsheet, name, requiredHeaders) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);

  const lastColumn = sheet.getLastColumn();
  const existingHeaders = lastColumn > 0
    ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0]
    : [];
  const missingHeaders = requiredHeaders.filter((header) => !existingHeaders.includes(header));
  if (missingHeaders.length > 0) {
    sheet.getRange(1, lastColumn + 1, 1, missingHeaders.length).setValues([missingHeaders]);
  }
}

// 처음 생긴 빈 기본 탭은 지웁니다.
function removeEmptyDefaultSheet(spreadsheet) {
  spreadsheet.getSheets().forEach((sheet) => {
    const isDefaultSheet = sheet.getName() === 'Sheet1' || sheet.getName() === '시트1';
    const isEmpty = sheet.getLastRow() === 0 && sheet.getLastColumn() === 0;
    if (isDefaultSheet && isEmpty) spreadsheet.deleteSheet(sheet);
  });
}

function getConfiguredSpreadsheet() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty('SHEET_ID');
  const folderId = properties.getProperty('FOLDER_ID');
  if (!spreadsheetId || !folderId) {
    throw createUserError('시트와 사진 폴더가 아직 없습니다. npm.cmd run gas:init을 실행하세요.');
  }

  try {
    DriveApp.getFolderById(folderId);
    return SpreadsheetApp.openById(spreadsheetId);
  } catch (error) {
    throw createUserError('시트와 사진 폴더가 아직 없습니다. npm.cmd run gas:init을 실행하세요.');
  }
}

// ---- read, append, update: 시트 읽고 쓰기 ----

// 탭마다 1행의 머리글을 이름으로 쓴 줄 목록을 돌려줍니다. 없는 탭은 빈 목록입니다.
function readSheets(spreadsheet, tabNames) {
  if (!Array.isArray(tabNames)) throw new Error('탭 이름 목록이 필요합니다.');
  const result = {};
  tabNames.forEach((tabName) => {
    const sheet = spreadsheet.getSheetByName(tabName);
    result[tabName] = sheet ? readSheetRows(sheet) : [];
  });
  return result;
}

function readSheetRows(sheet) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < 2 || lastColumn === 0) return [];

  const values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  const headers = values[0];
  return values.slice(1).filter((row) => row.some((value) => value !== '' && value !== null)).map((row) => {
    const item = {};
    headers.forEach((header, index) => {
      if (header !== '' && header !== null) item[header] = readCellValue(row[index]);
    });
    return item;
  });
}

// 여러 탭의 여러 줄을 머리글 순서대로 맨 아래에 한 번에 더합니다.
function appendRows(spreadsheet, rowsByTab) {
  if (!rowsByTab || typeof rowsByTab !== 'object' || Array.isArray(rowsByTab)) {
    throw new Error('더할 줄을 확인하세요.');
  }

  let added = 0;
  Object.keys(rowsByTab).forEach((tabName) => {
    const rows = rowsByTab[tabName];
    if (!Array.isArray(rows)) throw new Error('더할 줄을 확인하세요.');
    const sheet = spreadsheet.getSheetByName(tabName);
    if (!sheet) throw new Error('시트 탭을 찾을 수 없습니다.');
    if (rows.length === 0) return;

    const headers = getSheetHeaders(sheet);
    if (headers.length === 0) throw new Error('시트 머리글을 찾을 수 없습니다.');
    const values = rows.map((row) => headers.map((header) => toSheetValue(row[header])));
    sheet.getRange(sheet.getLastRow() + 1, 1, values.length, headers.length).setValues(values);
    added += values.length;
  });
  return { added: added };
}

// key 칸 값이 value인 줄에서 changes에 있는 칸만 바꿉니다.
function updateRow(spreadsheet, request) {
  const sheet = spreadsheet.getSheetByName(request.tab);
  if (!sheet || typeof request.key !== 'string' || !request.changes || typeof request.changes !== 'object') {
    throw createUserError('수정할 기록이 없습니다.');
  }

  const headers = getSheetHeaders(sheet);
  const keyColumn = headers.indexOf(request.key);
  if (keyColumn < 0 || sheet.getLastRow() < 2) throw createUserError('수정할 기록이 없습니다.');

  const keyValues = sheet.getRange(2, keyColumn + 1, sheet.getLastRow() - 1, 1).getValues();
  const matchIndex = keyValues.findIndex((row) => valuesEqual(readCellValue(row[0]), request.value));
  if (matchIndex < 0) throw createUserError('수정할 기록이 없습니다.');

  const rowNumber = matchIndex + 2;
  Object.keys(request.changes).forEach((header) => {
    const column = headers.indexOf(header);
    if (column >= 0) sheet.getRange(rowNumber, column + 1).setValue(toSheetValue(request.changes[header]));
  });
  return { updated: 1 };
}

function getSheetHeaders(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn === 0) return [];
  return sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
}

// 숫자는 숫자로, 빈 값은 빈칸으로, 그 밖의 글은 앞에 작은따옴표(')를 붙여 씁니다.
function toSheetValue(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return value;
  return "'" + String(value);
}

// 날짜로 읽힌 칸은 "2026-10-27 19:05:30" 형식의 글자로 바꿉니다.
function readCellValue(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  if (typeof value === 'string' && value.charAt(0) === "'") return value.slice(1);
  return value;
}

function valuesEqual(left, right) {
  if (left instanceof Date) left = readCellValue(left);
  if (right instanceof Date) right = readCellValue(right);
  return left === right;
}

// ---- savePhoto, getPhoto: 드라이브 사진 저장·꺼내기 ----

// 사진 폴더에 저장하고 파일 ID를 돌려줍니다. 공유 설정은 바꾸지 않습니다(나만 봄).
function savePhoto(request) {
  if (typeof request.name !== 'string' || typeof request.mimeType !== 'string' || typeof request.base64 !== 'string') {
    throw new Error('사진 정보를 확인하세요.');
  }

  const properties = PropertiesService.getScriptProperties();
  const folder = DriveApp.getFolderById(properties.getProperty('FOLDER_ID'));
  const bytes = Utilities.base64Decode(request.base64);
  const blob = Utilities.newBlob(bytes, request.mimeType, request.name);
  const file = folder.createFile(blob);
  return { id: file.getId() };
}

// 사진 폴더 안의 그 파일을 돌려줍니다.
function getPhoto(fileId) {
  if (typeof fileId !== 'string' || fileId === '') {
    throw createUserError('등록된 사진이 없습니다.');
  }

  const properties = PropertiesService.getScriptProperties();
  const folder = DriveApp.getFolderById(properties.getProperty('FOLDER_ID'));
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.getId() === fileId) {
      return {
        mimeType: file.getMimeType(),
        base64: Utilities.base64Encode(file.getBlob().getBytes()),
      };
    }
  }
  throw createUserError('등록된 사진이 없습니다.');
}

// ---- saveGeminiResult, listGeminiResults: 판독 결과 저장·읽기 ----

// gemini_results 탭에 한 줄을 더합니다. images와 result는 JSON 글로 받습니다.
function saveGeminiResult(spreadsheet, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw createUserError('판독 결과를 확인하세요.');
  }
  if (typeof record.images !== 'string' || typeof record.result !== 'string') {
    throw createUserError('판독 결과의 사진과 항목은 JSON 글이어야 합니다.');
  }
  try {
    JSON.parse(record.images);
    JSON.parse(record.result);
  } catch (error) {
    throw createUserError('판독 결과의 사진과 항목을 읽을 수 없습니다.');
  }

  const appended = appendRows(spreadsheet, { gemini_results: [record] });
  return { saved: appended.added };
}

// gemini_results 탭을 읽습니다. inspection_id를 빼면 모든 검사의 결과입니다.
function listGeminiResults(spreadsheet, inspectionId) {
  if (inspectionId !== undefined && typeof inspectionId !== 'string') {
    throw createUserError('검사번호를 확인하세요.');
  }

  const sheet = spreadsheet.getSheetByName('gemini_results');
  if (!sheet) return { results: [] };

  const rows = readSheetRows(sheet)
    .filter((row) => inspectionId === undefined || row.inspection_id === inspectionId)
    .map((row) => ({
      ...row,
      images: parseGeminiJsonCell(row.images, []),
      result: parseGeminiJsonCell(row.result, {}),
    }));
  return { results: rows };
}

function parseGeminiJsonCell(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  try {
    return JSON.parse(String(value));
  } catch (error) {
    throw createUserError('저장된 판독 결과를 읽을 수 없습니다.');
  }
}

// ---- saveEvidenceQuery, listEvidenceQueries, saveEvidenceLink, listEvidenceLinks: 근거 답과 대조 기록 ----

// evidence_queries 탭에 한 줄을 더합니다. sources는 JSON 글로 받습니다.
function saveEvidenceQuery(spreadsheet, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw createUserError('근거 답을 확인하세요.');
  }
  if (typeof record.sources !== 'string') {
    throw createUserError('근거 답의 인용한 소스는 JSON 글이어야 합니다.');
  }
  try {
    JSON.parse(record.sources);
  } catch (error) {
    throw createUserError('근거 답의 인용한 소스를 읽을 수 없습니다.');
  }

  const appended = appendRows(spreadsheet, { evidence_queries: [record] });
  return { saved: appended.added };
}

// evidence_queries 탭을 읽습니다. inspection_id를 빼면 모든 검사의 답입니다.
function listEvidenceQueries(spreadsheet, inspectionId) {
  if (inspectionId !== undefined && typeof inspectionId !== 'string') {
    throw createUserError('검사번호를 확인하세요.');
  }

  const sheet = spreadsheet.getSheetByName('evidence_queries');
  if (!sheet) return { queries: [] };

  const rows = readSheetRows(sheet)
    .filter((row) => inspectionId === undefined || row.inspection_id === inspectionId)
    .map((row) => ({ ...row, sources: parseGeminiJsonCell(row.sources, []) }));
  return { queries: rows };
}

// evidence_links 탭에 한 줄을 더합니다.
function saveEvidenceLink(spreadsheet, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw createUserError('대조 기록을 확인하세요.');
  }

  const appended = appendRows(spreadsheet, { evidence_links: [record] });
  return { saved: appended.added };
}

// evidence_links 탭을 읽습니다. inspection_id를 빼면 모든 검사의 기록입니다.
function listEvidenceLinks(spreadsheet, inspectionId) {
  if (inspectionId !== undefined && typeof inspectionId !== 'string') {
    throw createUserError('검사번호를 확인하세요.');
  }

  const sheet = spreadsheet.getSheetByName('evidence_links');
  if (!sheet) return { links: [] };

  const rows = readSheetRows(sheet)
    .filter((row) => inspectionId === undefined || row.inspection_id === inspectionId);
  return { links: rows };
}

// ---- saveInspectionRecord, listInspectionRecords: 내 판단 저장·이력 ----

var DEFECT_CODES = ['D01', 'D02', 'D03', 'D04'];

// 판단 한 줄, 고른 불량 줄을 쌓고, inspections 탭의 그 검사 줄 content_version을 판단의 기록 버전으로 고칩니다.
// 판단은 지우거나 덮어쓰지 않습니다. 탭을 만들지는 않으므로 탭이 없으면 일을 하지 않습니다(gas:init으로 만듭니다).
function saveInspectionRecord(spreadsheet, request) {
  const record = request.record;
  const defects = request.defects === undefined ? [] : request.defects;
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw createUserError('판단을 확인하세요.');
  }
  if (typeof record.record_id !== 'string' || typeof record.inspection_id !== 'string') {
    throw createUserError('판단을 확인하세요.');
  }
  if (record.decision !== 'OK' && record.decision !== 'NG' && record.decision !== 'HOLD') {
    throw createUserError('판정을 골라 주세요.');
  }
  if (typeof record.change_reason !== 'string' || record.change_reason.replace(/\s/g, '') === '') {
    throw createUserError('변경 사유를 적어 주세요.');
  }
  if (typeof record.content_version !== 'number') {
    throw createUserError('판단의 기록 버전을 확인하세요.');
  }
  if (!Array.isArray(defects) || defects.some((code) => DEFECT_CODES.indexOf(code) < 0)) {
    throw createUserError('불량 항목을 확인하세요.');
  }

  // 아무것도 쓰기 전에 탭과 검사 줄이 있는지 먼저 봅니다(일부만 저장되지 않게 하려는 것입니다).
  ['inspection_records', 'record_defects', 'inspections'].forEach((tabName) => {
    if (!spreadsheet.getSheetByName(tabName)) {
      throw createUserError('판단 기록 탭이 아직 없습니다. npm.cmd run gas:init을 실행하세요.');
    }
  });
  if (!hasSheetRow(spreadsheet.getSheetByName('inspections'), 'inspection_id', record.inspection_id)) {
    throw createUserError('수정할 기록이 없습니다.');
  }

  const rows = {
    inspection_records: [record],
    record_defects: defects.map((code) => ({ record_id: record.record_id, defect_code: code })),
  };
  appendRows(spreadsheet, rows);
  updateRow(spreadsheet, {
    tab: 'inspections',
    key: 'inspection_id',
    value: record.inspection_id,
    changes: { content_version: record.content_version },
  });
  return { saved: 1 };
}

// 한 검사의 판단 줄과 그 판단들의 불량 줄을 읽어 돌려줍니다. 탭이 없으면 빈 목록입니다.
function listInspectionRecords(spreadsheet, inspectionId) {
  if (typeof inspectionId !== 'string' || inspectionId === '') {
    throw createUserError('검사번호를 확인하세요.');
  }

  const recordSheet = spreadsheet.getSheetByName('inspection_records');
  const defectSheet = spreadsheet.getSheetByName('record_defects');
  const records = recordSheet
    ? readSheetRows(recordSheet).filter((row) => row.inspection_id === inspectionId)
    : [];
  const recordIds = {};
  records.forEach((row) => { recordIds[row.record_id] = true; });
  const defects = defectSheet
    ? readSheetRows(defectSheet).filter((row) => recordIds[row.record_id] === true)
    : [];
  return { records: records, defects: defects };
}

// key 칸 값이 value인 줄이 있는지 봅니다.
function hasSheetRow(sheet, key, value) {
  const headers = getSheetHeaders(sheet);
  const column = headers.indexOf(key);
  if (column < 0 || sheet.getLastRow() < 2) return false;
  const values = sheet.getRange(2, column + 1, sheet.getLastRow() - 1, 1).getValues();
  return values.some((row) => valuesEqual(readCellValue(row[0]), value));
}

// ---- runGemini, setOnePortKey: OnePort를 거쳐 Gemini로 판독 ----

// 지시문, 검사 정보, 검사기준 원문, 드라이브 사진을 OnePort(Chat Completions 모양)로 보내고 6항목을 받습니다.
// 실패해도 저절로 다시 부르거나 다른 모델로 바꾸지 않습니다. 키 값은 로그와 오류 문장에 남기지 않습니다.
function runGemini(request) {
  if (
    !request ||
    typeof request.instruction !== 'string' ||
    typeof request.product_name !== 'string' ||
    typeof request.weight !== 'string' ||
    typeof request.revision !== 'string' ||
    typeof request.standard !== 'string' ||
    !Array.isArray(request.imageIds) ||
    request.imageIds.length === 0
  ) {
    throw createUserError('판독에 필요한 검사 정보와 사진을 확인하세요.');
  }

  const apiKey = PropertiesService.getScriptProperties().getProperty('ONEPORT_API_KEY');
  if (!apiKey) throw createUserError('OnePort 키가 없습니다.');

  // 글 조각: 지시문, 검사 정보, 검사기준 원문, 답 모양
  const content = [{
    type: 'text',
    text: [
      request.instruction,
      `검사 정보: 제품 ${request.product_name || '제품 미지정'}, 중량 ${request.weight || '미측정'}, 적용 검사기준 ${request.revision}.`,
      `검사기준 원문:\n${request.standard}`,
      '아래 6개 항목의 JSON으로만 답해 주세요: 판정, 불량유형, 관찰·수치 근거, 적용 기준과 출처, 권고 조치, 사람 승인 필요 여부. 판정은 OK, NG, HOLD 중 하나로 작성해 주세요.',
    ].join('\n\n'),
  }];
  let totalImageBytes = 0;

  // 사진 조각: 한 장에 하나씩 data 주소로 붙입니다. 원래 크기 합계가 3MB를 넘으면 부르지 않습니다.
  request.imageIds.forEach((imageId) => {
    if (typeof imageId !== 'string' || imageId === '') {
      throw createUserError('등록된 사진이 없습니다.');
    }

    let file;
    try {
      file = DriveApp.getFileById(imageId);
    } catch (error) {
      throw createUserError('등록된 사진이 없습니다.');
    }
    const blob = file.getBlob();
    const bytes = blob.getBytes();
    const mimeType = blob.getContentType() || file.getMimeType();
    if (!mimeType || mimeType.indexOf('image/') !== 0) {
      throw createUserError('등록된 사진이 없습니다.');
    }
    totalImageBytes += bytes.length;
    if (totalImageBytes > 3 * 1024 * 1024) {
      throw createUserError('사진이 너무 커서 판독할 수 없습니다.');
    }
    content.push({
      type: 'image_url',
      image_url: { url: `data:${mimeType};base64,${Utilities.base64Encode(bytes)}` },
    });
  });

  let response;
  try {
    response = UrlFetchApp.fetch('https://oneport.kr/v1/chat/completions', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: `Bearer ${apiKey}` },
      payload: JSON.stringify({
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', content: content }],
        response_format: { type: 'json_object' },
        max_tokens: 8192,
      }),
      muteHttpExceptions: true,
      timeoutSeconds: 120,
    });
  } catch (error) {
    throw createUserError('OnePort에 연결하지 못했습니다. 2분쯤 뒤 다시 눌러 주세요.');
  }

  const statusCode = response.getResponseCode();
  let responseBody = {};
  try {
    responseBody = JSON.parse(response.getContentText());
  } catch (error) {
    if (statusCode < 200 || statusCode >= 300) {
      throw createUserError(getOnePortErrorMessage(statusCode, {}, apiKey));
    }
    throw createUserError('AI 응답 형식이 올바르지 않아 판독하지 못했습니다.');
  }

  if (statusCode < 200 || statusCode >= 300) {
    throw createUserError(getOnePortErrorMessage(statusCode, responseBody, apiKey));
  }

  // 답 글은 choices[0].message.content에 있습니다. 앞뒤 코드 블록 표시(```json)는 떼고 읽습니다.
  const contentText = responseBody && responseBody.choices && responseBody.choices[0] &&
    responseBody.choices[0].message && responseBody.choices[0].message.content;
  if (typeof contentText !== 'string') {
    throw createUserError('AI 응답 형식이 올바르지 않아 판독하지 못했습니다.');
  }

  const jsonText = contentText.trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  let parsedResult;
  try {
    parsedResult = JSON.parse(jsonText);
  } catch (error) {
    throw createUserError('AI 응답 형식이 올바르지 않아 판독하지 못했습니다.');
  }

  // 함께 쓰는 통과 검사(gemini-result.js): 6항목이 모두 있고 판정이 OK·NG·HOLD면 통과
  const result = normalizeGeminiResult(parsedResult);
  if (!result) throw createUserError('AI 응답 형식이 올바르지 않아 판독하지 못했습니다.');
  return result;
}

// gas:init이 .env의 OnePort 키를 스크립트 속성 ONEPORT_API_KEY에 넣을 때 씁니다.
function setOnePortKey(key) {
  if (typeof key !== 'string' || key === '') {
    throw createUserError('OnePort 키가 .env에 없습니다.');
  }
  PropertiesService.getScriptProperties().setProperty('ONEPORT_API_KEY', key);
  return { saved: true };
}

// OnePort 오류 코드를 판독 실패 이유 문장으로 바꿉니다.
function getOnePortErrorMessage(statusCode, responseBody, apiKey) {
  const error = responseBody && responseBody.error && typeof responseBody.error === 'object'
    ? responseBody.error
    : {};
  const safeMessage = sanitizeOnePortText(error.message || '요청에 실패했습니다.', apiKey);

  if (statusCode === 401 && error.reason === 'key_revoked') {
    return '이 OnePort 키는 꺼져 있습니다(코드 401). 다른 키로 바꿔 주세요.';
  }
  if (statusCode === 401) return 'OnePort 키가 맞지 않습니다(코드 401). 키를 다시 넣어 주세요.';
  if (statusCode === 402) return 'OnePort 잔액이 부족해 판독하지 못했습니다(코드 402). 다른 키로 바꿔 주세요.';
  if (statusCode === 403) return '이 OnePort 키로는 판독 모델을 쓸 수 없습니다(코드 403). 다른 키로 바꿔 주세요.';
  if (statusCode === 404) return 'OnePort에서 판독 모델을 찾지 못했습니다(코드 404). 모델 이름을 확인해 주세요.';
  if (statusCode === 413) return '사진이 너무 커서 판독할 수 없습니다(코드 413).';
  if (
    statusCode === 429 &&
    (error.code === 'key_limit_exceeded' || error.type === 'key_limit_exceeded')
  ) {
    return 'OnePort 키의 사용 한도를 다 썼습니다(코드 429). 다른 키로 바꿔 주세요.';
  }
  if ([429, 500, 502, 503, 504].includes(statusCode)) {
    return `AI 판독 서버가 붐빕니다(코드 ${statusCode}). 2분쯤 뒤 다시 눌러 주세요.`;
  }
  return `OnePort 오류(코드 ${statusCode}): ${safeMessage}`;
}

// 오류 설명에 키 값이나 Bearer 뒤의 글이 들어 있으면 [가림]으로 바꿉니다.
function sanitizeOnePortText(value, apiKey) {
  let text = String(value);
  if (apiKey) text = text.split(apiKey).join('[가림]');
  return text.replace(/Bearer\s+[^\s"'`,}]+/gi, 'Bearer [가림]');
}

// ---- 함께 쓰는 도우미 ----

// 사용자에게 보여 줄 안내 문장으로 오류를 만듭니다. 그 문장을 userMessage에도 담습니다.
function createUserError(message) {
  const error = new Error(message);
  error.userMessage = message;
  return error;
}

function jsonOutput(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
