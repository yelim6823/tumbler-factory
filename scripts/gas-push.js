// npm.cmd run gas:push — gas 폴더의 코드를 Google에 덮어써서 올립니다.
// 출력에 "Pushed"나 "Script is already up to date"가 있을 때만 성공으로 봅니다.
const { spawnSync } = require('node:child_process');
const { copyFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');

// 서버와 Apps Script가 함께 쓰는 코드(shared/gemini-result.js)를 gas 폴더로 복사한 뒤 함께 올립니다.
const sharedSource = path.join(process.cwd(), 'shared', 'gemini-result.js');
const gasDirectory = path.join(process.cwd(), 'gas');
mkdirSync(gasDirectory, { recursive: true });
copyFileSync(sharedSource, path.join(gasDirectory, 'gemini-result.js'));

const result = spawnSync('npx --yes @google/clasp@3.4.1 push --force', {
  shell: true,
  encoding: 'utf8',
});
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

if (output.includes('Pushed') || output.includes('Script is already up to date')) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  console.log('Google에 코드를 올렸습니다.');
} else if (output.includes('invalid_grant')) {
  console.error('구글 로그인이 만료됐을 수 있습니다. npm.cmd run gas:login을 다시 하세요.');
  process.exitCode = 1;
} else {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) console.error(result.error.message);
  if (result.status === 0) console.error('Google에 코드를 올렸다는 응답이 없습니다.');
  process.exitCode = result.status || 1;
}
