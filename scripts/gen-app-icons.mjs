#!/usr/bin/env node
/**
 * 앱 아이콘 생성기 — 보이스저장소(task-039).
 *
 *   npm run apk:icons        (= node scripts/gen-app-icons.mjs)
 *
 * ── 이 파일이 아이콘의 유일한 원본이다 ──────────────────────────────────────
 * 도안은 아래 `ART()` 하나뿐이고, 안드로이드 적응형 아이콘(전경·배경)·구형 런처 PNG·
 * 참조용 마스터 SVG를 전부 여기서 뽑는다. **아이콘을 고칠 때는 산출물(res/ 아래 파일)을
 * 손대지 말고 `ART()`/색상 상수를 고친 뒤 이 스크립트를 다시 돌린다.** 그래야 밀도별
 * PNG 일곱 벌이 서로 어긋나지 않는다.
 *
 * 런처 아이콘은 APK 안에 들어가므로, 바꾼 뒤에는 APK 재빌드·재설치가 필요하다
 * (웹 배포로는 바뀌지 않는다 — `capacitor.config.ts` 주석의 "껍데기" 설명 참고).
 *
 * ── sharp 의존성 ───────────────────────────────────────────────────────────
 * NFS(noexec)에는 node_modules가 없으므로 미러(~/.node-local/voicevault)의 것을 빌려 쓴다.
 * `sharp`는 Next.js가 끌어오는 패키지라 package.json에 직접 적혀 있지 않다 — 이 스크립트는
 * 빌드·런타임 경로가 아니라 **아이콘을 다시 뽑을 때만** 도는 개발 도구이므로 그 가정을
 * 받아들인다. 없으면 아래에서 무엇을 하면 되는지 알려주고 종료한다.
 */
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync, existsSync, readdirSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MIRROR = process.env.VOICEVAULT_LOCAL ?? join(homedir(), '.node-local/voicevault')

let sharp
try {
  sharp = createRequire(join(MIRROR, 'package.json'))('sharp')
} catch {
  console.error(
    `[gen-app-icons] sharp를 찾지 못했습니다(${MIRROR}). 미러에서 \`npm install\`을 먼저 돌리세요.`,
  )
  process.exit(1)
}

// ── 색 ──────────────────────────────────────────────────────────────────────
const BG_FROM = '#4338CA' // indigo-700
const BG_TO = '#7C3AED' // violet-600
const INK = '#FFFFFF' // 마이크 본체
const ACCENT = '#FCD34D' // amber-300 — 음파와 전사된 글줄

/**
 * 도안 — 1024×1024 좌표계. 왼쪽 음파 호(입력) · 가운데 마이크 · 오른쪽 글줄(전사 결과).
 * `mono=true`면 전부 흰색으로 그린다(안드로이드 13+ 테마 아이콘은 알파만 쓴다).
 */
function ART(mono = false) {
  const accent = mono ? '#FFFFFF' : ACCENT
  const ink = mono ? '#FFFFFF' : INK
  return `
  <path d="M 372 330 a 118 118 0 0 0 0 236" stroke="${accent}" stroke-width="22" fill="none" stroke-linecap="round"/>
  <path d="M 406 372 a 68 68 0 0 0 0 152" stroke="${accent}" stroke-width="22" fill="none" stroke-linecap="round"/>
  <line x1="616" y1="358" x2="700" y2="358" stroke="${accent}" stroke-width="22" stroke-linecap="round"/>
  <line x1="616" y1="410" x2="732" y2="410" stroke="${accent}" stroke-width="22" stroke-linecap="round"/>
  <line x1="616" y1="462" x2="682" y2="462" stroke="${accent}" stroke-width="22" stroke-linecap="round"/>
  <path d="M 400 470 A 112 112 0 0 0 624 470" stroke="${ink}" stroke-width="26" fill="none" stroke-linecap="round"/>
  <line x1="512" y1="578" x2="512" y2="648" stroke="${ink}" stroke-width="26" stroke-linecap="round"/>
  <line x1="438" y1="648" x2="586" y2="648" stroke="${ink}" stroke-width="26" stroke-linecap="round"/>
  <rect x="454" y="296" width="116" height="204" rx="58" fill="${ink}"/>`
}

/**
 * 도안의 실제 경계(스트로크 굵기 포함). 적응형 아이콘 안전 영역 계산에만 쓴다.
 * 좌: 372-118-11 · 우: 732+11 · 상: 296(캡슐) · 하: 648+11.
 */
const BOX = { x: 243, y: 296, w: 500, h: 363 }
const CX = BOX.x + BOX.w / 2
const CY = BOX.y + BOX.h / 2

/**
 * 적응형 아이콘 전경 축척.
 *
 * 108dp 캔버스에서 실제로 보이는 것은 가운데 72dp이고, 어떤 마스크(원·둥근사각·물방울)로
 * 잘려도 남는 안전 영역은 **지름 66dp 원**이다. 도안의 중심에서 가장 먼 점까지 거리가
 * 그 반지름 33 안에 들어와야 모서리가 잘리지 않는다.
 *   half-diagonal = √(250² + 181.5²) ≈ 308.9  →  308.9 × 0.095 ≈ 29.3 < 33 ✓
 * 결과 폭은 500 × 0.095 = 47.5dp(보이는 영역 72dp의 66%)로, 런처에서 흔한 비율이다.
 */
const FG_SCALE = 0.095

const gradientDef = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${BG_FROM}"/><stop offset="1" stop-color="${BG_TO}"/>
    </linearGradient></defs>`

const MASKS = {
  /** 둥근 사각(구형 런처 기본). */
  squircle: '<rect x="0" y="0" width="1024" height="1024" rx="224" fill="url(#bg)"/>',
  /** 원형(ic_launcher_round). */
  circle: '<circle cx="512" cy="512" r="512" fill="url(#bg)"/>',
  /** 전체(마스킹 없는 참조용 마스터). */
  square: '<rect x="0" y="0" width="1024" height="1024" fill="url(#bg)"/>',
}

/** 배경 + 도안이 모두 들어간 완성 아이콘(구형 런처·미리보기용). */
function fullIconSvg(px, mask) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 1024 1024">
    ${gradientDef}${MASKS[mask]}${ART()}
  </svg>`
}

/** 적응형 아이콘 전경 레이어 — 108dp 전체, 투명 바탕, 도안을 안전 영역 안으로 축소·정렬. */
function foregroundSvg(px, mono = false) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 108 108">
    <g transform="translate(54 54) scale(${FG_SCALE}) translate(${-CX} ${-CY})">${ART(mono)}</g>
  </svg>`
}

/** 적응형 아이콘 배경 레이어. 벡터 그라디언트는 API 24+라 minSdk 23을 위해 shape을 쓴다. */
const BACKGROUND_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- scripts/gen-app-icons.mjs 가 생성 : 직접 고치지 말고 스크립트를 다시 돌린다 -->
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient
        android:type="linear"
        android:angle="315"
        android:startColor="${BG_FROM}"
        android:endColor="${BG_TO}" />
</shape>
`

const ADAPTIVE_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- scripts/gen-app-icons.mjs 가 생성 : 직접 고치지 말고 스크립트를 다시 돌린다 -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <!-- 안드로이드 13+ 테마 아이콘 : 알파만 쓰이고 색은 배경화면을 따른다 -->
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`

/** 밀도 배수 — 런처 아이콘 기준 48dp, 적응형 레이어 기준 108dp. */
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

async function writePng(svg, out) {
  mkdirSync(dirname(out), { recursive: true })
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out)
}

function writeText(out, text) {
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, text)
}

async function main() {
  const res = join(ROOT, 'android/app/src/main/res')
  const written = []

  // ── 적응형 아이콘(API 26+) ──
  writeText(join(res, 'drawable/ic_launcher_background.xml'), BACKGROUND_XML)
  writeText(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), ADAPTIVE_XML)
  writeText(join(res, 'mipmap-anydpi-v26/ic_launcher_round.xml'), ADAPTIVE_XML)
  written.push('drawable/ic_launcher_background.xml', 'mipmap-anydpi-v26/ic_launcher{,_round}.xml')

  // ── 밀도별 PNG : 적응형 레이어(108dp) + 구형 런처 아이콘(48dp) ──
  for (const [name, f] of Object.entries(DENSITY)) {
    const dir = join(res, `mipmap-${name}`)
    await writePng(foregroundSvg(Math.round(108 * f)), join(dir, 'ic_launcher_foreground.png'))
    await writePng(foregroundSvg(Math.round(108 * f), true), join(dir, 'ic_launcher_monochrome.png'))
    await writePng(fullIconSvg(Math.round(48 * f), 'squircle'), join(dir, 'ic_launcher.png'))
    await writePng(fullIconSvg(Math.round(48 * f), 'circle'), join(dir, 'ic_launcher_round.png'))
    written.push(`mipmap-${name}/ic_launcher{,_round,_foreground,_monochrome}.png`)
  }

  // ── 스플래시 : Capacitor 기본 로고를 걷어낸 단색. 아이콘은 안드로이드 12+ 시스템
  //    스플래시가 띄우므로 여기에는 배경색만 있으면 된다. 크기는 원본 그대로 유지한다. ──
  for (const d of readdirSync(res).filter((x) => x.startsWith('drawable'))) {
    const p = join(res, d, 'splash.png')
    if (!existsSync(p)) continue
    const { width, height } = await sharp(p).metadata()
    const tmp = `${p}.tmp.png`
    await sharp({ create: { width, height, channels: 3, background: BG_FROM } })
      .png()
      .toFile(tmp)
    renameSync(tmp, p)
    written.push(`${d}/splash.png (${width}×${height})`)
  }

  // ── 참조용 마스터 SVG(사람이 보는 원본. 산출물이지 입력이 아니다) ──
  writeText(
    join(ROOT, 'docs/brand/app-icon.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">\n` +
      `<!-- 보이스저장소 앱 아이콘 : 마이크 + 음파(입력) + 글줄(전사 결과). scripts/gen-app-icons.mjs 가 생성 -->\n` +
      `${gradientDef}${MASKS.squircle}${ART()}\n</svg>\n`,
  )
  written.push('docs/brand/app-icon.svg')

  for (const w of written) console.log('  ✓', w)
  console.log('\n[gen-app-icons] 완료. APK를 다시 빌드해야 기기에 반영됩니다: npm run apk:build')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
