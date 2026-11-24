import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// 지시문과 근거 질문입니다. 종류 이름(kind)은 Gemini 판독 지시문이 gemini, NotebookLM 근거 질문이 notebooklm입니다.
// prompts 폴더의 gemini-v1~v3.md, notebooklm-v1~v3.md는 "기본 원문"이라 고치지 않고,
// 설정에서 고친 글은 runtime/custom-prompts.json에 "v3 · 수정본 10-30 14:05" 같은 새 버전으로 쌓습니다.
export type PromptKind = 'gemini' | 'notebooklm';

interface PromptRecord {
  name: string;
  text: string;
  custom: boolean;
}

interface SavedPrompt {
  name: string;
  text: string;
  kind?: PromptKind;
}

const defaultPromptNames = ['v1', 'v2', 'v3'] as const;

// kind를 빼면 gemini입니다. 알 수 없는 종류면 null입니다.
function readKind(value: unknown): PromptKind | null {
  if (value === undefined) return 'gemini';
  return value === 'gemini' || value === 'notebooklm' ? value : null;
}

function getDefaultPrompts(kind: PromptKind): PromptRecord[] {
  return defaultPromptNames.map((name) => ({
    name,
    text: readFileSync(path.join(process.cwd(), 'prompts', `${kind}-${name}.md`), 'utf8'),
    custom: false,
  }));
}

function getCustomPromptsPath(): string {
  return path.join(process.cwd(), 'runtime', 'custom-prompts.json');
}

// 수정본 파일의 모든 줄. kind가 없는 수정본은 gemini로 봅니다.
function readAllCustomPrompts(): Array<SavedPrompt & { kind: PromptKind }> {
  const filePath = getCustomPromptsPath();
  if (!existsSync(filePath)) return [];

  const value: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is SavedPrompt =>
        typeof item?.name === 'string' && typeof item?.text === 'string',
    )
    .map((item) => ({ ...item, kind: item.kind === 'notebooklm' ? 'notebooklm' : 'gemini' }));
}

function readCustomPrompts(kind: PromptKind): SavedPrompt[] {
  return readAllCustomPrompts()
    .filter((prompt) => prompt.kind === kind)
    .map(({ name, text }) => ({ name, text }));
}

// 이름(v1~v3 또는 수정본 이름)으로 지시문·근거 질문을 찾습니다. 판독하거나 근거를 물을 때 씁니다.
export function findPrompt(name: string, kind: PromptKind = 'gemini'): SavedPrompt | undefined {
  const defaults = getDefaultPrompts(kind).map(({ name: promptName, text }) => ({ name: promptName, text }));
  return [...defaults, ...readCustomPrompts(kind)].find((prompt) => prompt.name === name);
}

// 한국 시각 "MM-DD HH:MM"
function getKoreanTimestamp(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.month}-${values.day} ${values.hour}:${values.minute}`;
}

@Controller('api/prompts')
export class PromptsController {
  // 목록(기본 원문 v1~v3 다음에 수정본). kind를 빼면 gemini입니다.
  @Get()
  getPrompts(@Query('kind') kindValue?: string): { default: string; prompts: PromptRecord[] } {
    const kind = readKind(kindValue);
    if (!kind) throw new BadRequestException('지시문 종류를 확인하세요.');

    const prompts = [
      ...getDefaultPrompts(kind),
      ...readCustomPrompts(kind).map((prompt) => ({ ...prompt, custom: true })),
    ];
    return { default: 'v3', prompts };
  }

  // 수정본 저장. base는 고쳐 쓴 기본 원문 이름(v1~v3)이고, kind를 빼면 gemini입니다.
  @Post()
  savePrompt(@Body() body: { base?: unknown; text?: unknown; kind?: unknown }): PromptRecord {
    const kind = readKind(body?.kind);
    if (!kind) throw new BadRequestException('지시문 종류를 확인하세요.');
    if (
      typeof body?.base !== 'string' ||
      !defaultPromptNames.includes(body.base as (typeof defaultPromptNames)[number]) ||
      typeof body.text !== 'string'
    ) {
      throw new BadRequestException('지시문 버전과 내용을 확인하세요.');
    }

    const saved: SavedPrompt = {
      name: `${body.base} · 수정본 ${getKoreanTimestamp()}`,
      text: body.text,
    };
    const filePath = getCustomPromptsPath();
    mkdirSync(path.dirname(filePath), { recursive: true });
    // 다른 종류의 수정본도 그대로 두고, 새 줄에는 kind를 함께 적습니다.
    const allPrompts = readAllCustomPrompts();
    allPrompts.push({ name: saved.name, text: saved.text, kind });
    writeFileSync(filePath, `${JSON.stringify(allPrompts, null, 2)}\n`, 'utf8');

    return { ...saved, custom: true };
  }
}
