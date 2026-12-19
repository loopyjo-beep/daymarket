// 앱에 넣을 화면 파일을 www/ 로 복사한다. 시세·환율 데이터는 앱 안에 넣지 않고 웹 주소에서 매번 받아 온다.
import { mkdir, copyFile, rm } from 'node:fs/promises';
const FILES = [
  'index.html',
  'privacy.html', // 하단 "개인정보 처리방침" 링크가 앱 안에서도 열리도록
  'manifest.webmanifest',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
];
await rm('www', { recursive: true, force: true });
await mkdir('www', { recursive: true });
for (const f of FILES) await copyFile(f, `www/${f}`);
console.log(`www/ 준비 완료: ${FILES.join(', ')}`);
