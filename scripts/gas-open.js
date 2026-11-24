// npm.cmd run gas:open — .env의 웹앱 주소 끝에 ?authuser=0을 붙여 기본 브라우저로 엽니다(권한 승인용).
// 주소는 화면에 출력하지 않습니다.
const { spawnSync } = require('node:child_process');

const webAppUrl = process.env.GAS_WEBAPP_URL;
if (!webAppUrl) {
  console.error('.env에 웹앱 주소가 없습니다. 먼저 npm.cmd run gas:deploy를 실행하세요.');
  process.exit(1);
}

// 웹앱 주소에서 배포 번호만 검사해 꺼낸 뒤 Google 주소를 다시 조립합니다.
const deploymentId = /^https:\/\/script\.google\.com\/macros\/s\/(AKfyc[A-Za-z0-9_-]+)\/exec(?:\?.*)?$/.exec(webAppUrl)?.[1];
if (!deploymentId) {
  console.error('Google 권한 승인 창을 열지 못했습니다.');
  process.exit(1);
}

const url = `https://script.google.com/macros/s/${deploymentId}/exec?authuser=0`;
let result;
if (process.platform === 'win32') {
  // start의 첫 따옴표 쌍은 빈 창 제목입니다. windowsVerbatimArguments로 따옴표가 그대로 넘어가게 합니다.
  result = spawnSync('cmd.exe', ['/d', '/s', '/c', `start "" "${url}"`], {
    windowsVerbatimArguments: true,
    stdio: 'ignore',
  });
} else {
  result = spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
}

if (result.error || result.status !== 0) {
  console.error('Google 권한 승인 창을 열지 못했습니다.');
  process.exitCode = 1;
}
