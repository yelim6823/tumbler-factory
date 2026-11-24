import { BadGatewayException, Injectable } from '@nestjs/common';

// 서버가 .env의 GAS_WEBAPP_URL(웹앱 주소)로 Apps Script 코드에 일을 시키는 곳입니다.
// 웹앱 주소는 화면, 서버 창, 안내 문장에 넣지 않습니다.
const connectionError =
  'Google에 연결하지 못했습니다. 인터넷 연결과 권한 승인(npm.cmd run gas:open)을 확인하세요.';

interface GoogleWebAppSuccess<T> {
  ok: true;
  data: T;
}

interface GoogleWebAppFailure {
  ok: false;
  error: string;
}

type GoogleWebAppResponse<T> = GoogleWebAppSuccess<T> | GoogleWebAppFailure;

@Injectable()
export class GoogleWebAppClient {
  async call<T>(action: string, values: Record<string, unknown> = {}): Promise<T> {
    const url = process.env.GAS_WEBAPP_URL;
    if (!url) throw new BadGatewayException(connectionError);

    let response: Response;
    let result: GoogleWebAppResponse<T>;
    try {
      // 웹앱이 다른 주소로 넘겨 주면 따라갑니다.
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, action }),
        redirect: 'follow',
      });
      // JSON이 아닌 답(권한 승인 전 화면 등)이면 여기서 연결 실패가 됩니다.
      result = (await response.json()) as GoogleWebAppResponse<T>;
    } catch {
      throw new BadGatewayException(connectionError);
    }

    // Apps Script가 실패를 알리면 그 문장을 그대로 보여 줍니다.
    if (result && result.ok === false && typeof result.error === 'string') {
      throw new BadGatewayException(result.error);
    }
    if (!response.ok || !result || result.ok !== true || !('data' in result)) {
      throw new BadGatewayException(connectionError);
    }

    return result.data;
  }
}
