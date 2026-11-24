import { BadGatewayException, Injectable } from '@nestjs/common';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

// 서버가 NotebookLM에 질문하는 곳입니다. 질문할 때마다 notebooklm-mcp 실행 파일을 띄우고
// MCP(stdio, 줄 단위 JSON-RPC)로 notebook_query 도구 하나만 부른 뒤 끕니다.
// 노트북 ID, 도구 실행 파일 경로, nlm 출력은 서버 창과 화면에 옮겨 적지 않습니다.
const timeoutMessage = 'NotebookLM 응답 시간이 초과되었습니다. 자동 재시도하지 않습니다.';
const failureMessage = 'NotebookLM 질문에 실패했습니다. 로그인과 노트북 ID를 확인하세요.';
const waitMilliseconds = 150_000;

// 서버의 비밀값 셋은 도구에 넘기지 않습니다.
const secretNames = ['ONEPORT_API_KEY', 'GAS_WEBAPP_URL', 'SESSION_SECRET'];

export interface NotebookLmAnswer {
  answer: string;
  sources: string[];
}

interface ToolResult {
  status?: string;
  answer?: string;
  sources_used?: unknown;
  error_details?: { category?: string };
}

class QueryTimeout extends Error {}

@Injectable()
export class NotebookLmClient {
  async query(question: string): Promise<NotebookLmAnswer> {
    const notebookId = process.env.NOTEBOOKLM_NOTEBOOK_ID;
    const command = process.env.NOTEBOOKLM_MCP_COMMAND;
    if (!notebookId || !command) throw new BadGatewayException(failureMessage);

    try {
      return await this.run(this.startTool(command), notebookId, question);
    } catch (error) {
      if (error instanceof QueryTimeout) throw new BadGatewayException(timeoutMessage);
      throw new BadGatewayException(failureMessage);
    }
  }

  // 도구에 넘길 환경 변수: 컴퓨터 기본 값은 그대로 두고 서버의 비밀값 셋만 뺍니다.
  private makeEnvironment(): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = { ...process.env };
    for (const name of secretNames) delete environment[name];
    environment.NOTEBOOKLM_HL = 'ko';
    environment.NOTEBOOKLM_RATE_LIMIT_MAX_RETRIES = '0';
    return environment;
  }

  // 실행 파일을 띄웁니다. Windows 보안 설정(Application Control)이 서명 없는 .exe를 막는 PC에서는
  // 같은 도구의 파이썬(uv tool 폴더)으로 같은 서버를 띄웁니다.
  private startTool(command: string): Promise<ChildProcessWithoutNullStreams> {
    const environment = this.makeEnvironment();
    const attempts: Array<{ file: string; args: string[] }> = [
      { file: command, args: ['--transport', 'stdio'] },
    ];
    const python = this.findToolPython(command);
    if (python) {
      attempts.push({
        file: python,
        args: ['-c', 'from notebooklm_tools.mcp.server import main; main()', '--transport', 'stdio'],
      });
    }

    return new Promise((resolve, reject) => {
      const tryNext = (index: number): void => {
        if (index >= attempts.length) {
          reject(new Error('도구를 띄우지 못했습니다.'));
          return;
        }
        const { file, args } = attempts[index];
        let child: ChildProcessWithoutNullStreams;
        try {
          // 막힌 실행 파일은 spawn이 바로 오류를 던지기도 하므로 함께 잡습니다.
          child = spawn(file, args, { env: environment, windowsHide: true, stdio: 'pipe' });
        } catch {
          tryNext(index + 1);
          return;
        }
        child.once('error', () => tryNext(index + 1));
        child.once('spawn', () => {
          child.removeAllListeners('error');
          resolve(child);
        });
      };
      tryNext(0);
    });
  }

  // uv tool 폴더의 notebooklm-mcp-cli 파이썬. 도구 실행 파일과 같은 사용자 폴더 아래에 있습니다.
  private findToolPython(command: string): string | null {
    const candidates: string[] = [];
    if (process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'uv', 'tools', 'notebooklm-mcp-cli', 'Scripts', 'python.exe'));
    }
    candidates.push(
      path.join(path.dirname(command), '..', 'share', 'uv', 'tools', 'notebooklm-mcp-cli', 'bin', 'python'),
    );
    return candidates.find((candidate) => existsSync(candidate)) ?? null;
  }

  private run(
    toolPromise: Promise<ChildProcessWithoutNullStreams>,
    notebookId: string,
    question: string,
  ): Promise<NotebookLmAnswer> {
    return toolPromise.then(
      (tool) =>
        new Promise<NotebookLmAnswer>((resolve, reject) => {
          let buffer = '';
          let finished = false;
          const finish = (action: () => void): void => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            tool.kill();
            action();
          };
          const send = (message: unknown): void => {
            tool.stdin.write(`${JSON.stringify(message)}\n`);
          };

          const timer = setTimeout(() => finish(() => reject(new QueryTimeout())), waitMilliseconds);

          tool.on('error', () => finish(() => reject(new Error('실패'))));
          tool.on('exit', () => finish(() => reject(new Error('실패'))));
          tool.stdin.on('error', () => undefined);
          tool.stderr.on('data', () => undefined);
          tool.stdout.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8');
            let newline = buffer.indexOf('\n');
            while (newline >= 0) {
              const line = buffer.slice(0, newline).trim();
              buffer = buffer.slice(newline + 1);
              newline = buffer.indexOf('\n');
              if (!line) continue;

              let message: { id?: number; result?: Record<string, unknown>; error?: unknown };
              try {
                message = JSON.parse(line);
              } catch {
                continue;
              }

              if (message.id === 1) {
                // initialize의 답이 오면 initialized를 알리고 질문을 보냅니다.
                send({ jsonrpc: '2.0', method: 'notifications/initialized' });
                send({
                  jsonrpc: '2.0',
                  id: 2,
                  method: 'tools/call',
                  params: { name: 'notebook_query', arguments: { notebook_id: notebookId, query: question } },
                });
              } else if (message.id === 2) {
                finish(() => {
                  try {
                    resolve(this.readAnswer(message.result));
                  } catch (error) {
                    reject(error);
                  }
                });
              }
            }
          });

          send({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'tumbler-factory', version: '0.1.0' },
            },
          });
        }),
    );
  }

  // result.structuredContent를 읽고, 없으면 result.content의 글을 JSON으로 읽습니다.
  private readAnswer(result: Record<string, unknown> | undefined): NotebookLmAnswer {
    let value = result?.structuredContent as ToolResult | undefined;
    if (!value) {
      const content = result?.content;
      const text = Array.isArray(content) ? (content[0] as { text?: unknown } | undefined)?.text : undefined;
      if (typeof text !== 'string') throw new Error('실패');
      value = JSON.parse(text) as ToolResult;
    }

    if (value.status === 'error' && value.error_details?.category === 'deadline_exceeded') {
      throw new QueryTimeout();
    }
    if (value.status === 'error' || typeof value.answer !== 'string' || value.answer.trim() === '') {
      throw new Error('실패');
    }

    const sources = Array.isArray(value.sources_used)
      ? value.sources_used.filter((source): source is string => typeof source === 'string')
      : [];
    return { answer: value.answer, sources };
  }
}
