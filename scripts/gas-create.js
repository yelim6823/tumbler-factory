// npm.cmd run gas:create — 내 계정에 "tumbler-factory" Apps Script 프로젝트를 만들고 gas 폴더와 연결합니다.
// 앱 폴더 맨 위에 .clasp.json이 생기면 성공입니다.
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');

if (existsSync('.clasp.json')) {
  console.log('이미 프로젝트가 있습니다. 다시 만들지 않습니다.');
  process.exit(0);
}

mkdirSync('gas', { recursive: true });
const result = spawnSync(
  'npx --yes @google/clasp@3.4.1 create --type standalone --title tumbler-factory --rootDir gas',
  { shell: true, encoding: 'utf8' },
);

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

if (existsSync('.clasp.json')) {
  console.log('프로젝트를 만들었습니다.');
} else {
  // clasp가 0으로 끝나도 .clasp.json이 없으면 실패로 봅니다.
  if (result.error) console.error(result.error.message);
  if (result.status === 0) console.error('.clasp.json이 생기지 않았습니다.');
  process.exitCode = result.status || 1;
}
