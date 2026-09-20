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

// ── 색 (2026-09-20 리브랜드 — 폴더+마이크 배지, 웜 타우프) ──────────────────
const BG_FROM = '#8A7968' // 웜 타우프
const BG_TO = '#645848'
const INK = '#FFFFFF'

/**
 * 도안 — 폴더(보관·관리) + 마이크 배지(녹음), 1024×1024 좌표계.
 *
 * 단일 색조(흰색)라 배지를 폴더와 구분하는 "테두리"는 실선이 아니라 **진짜 알파 구멍**으로
 * 만든다 — 폴더 쪽에 배지 반지름+여백 크기의 원형 틈을 마스크로 뚫고, 그 틈 안에 배지를
 * 앉힌다. 배지 안의 마이크도 같은 방식(구멍)이다. 진짜 알파이므로 안드로이드 13+ 테마
 * 아이콘(단색 알파 레이어)에서도 색 없이 그대로 재현된다 — `mono` 인자는 그래서 더 이상
 * 아무것도 바꾸지 않는다(호출부 호환을 위해 인자는 남겨둔다).
 *
 * 좌우는 정확히 중앙(폭 572, x:226~798, 중심512)이지만, 상하는 **의도적으로 중앙이 아니다**
 * — 폴더(꽉 찬 사각형, 면적 ≈24만)와 배지(속 빈 얇은 원, 실제 채워진 면적 ≈2.8만)의 면적
 * 가중 중심은 바운딩박스 중심보다 약 38px 위에 있다. 바운딩박스만 기준으로 맞추면(아래
 * 두 상수가 y:283~821, 즉 위쪽 229·아래쪽 309로 대칭이 아니게 되는 지점) 눈에는 위로 뜬
 * 것처럼 보인다 — 그래서 CENTER_DY를 "수학적 중앙"(-117)보다 40px 아래(-77)로 잡았다.
 */
const CENTER_DX = -50
const CENTER_DY = -77
const BADGE = { cx: 706, cy: 758, r: 124, gap: 16, micScale: 0.46 }

const FOLDER_PATH =
  'M 300 360 h 180 l 40 48 h 304 a 24 24 0 0 1 24 24 v 328 a 24 24 0 0 1 -24 24 h -524 a 24 24 0 0 1 -24 -24 v -376 a 24 24 0 0 1 24 -24 z'

/** 1세대 "마이크 단독" 도안(캡슐+크래들+스탠드)을 배지 안 구멍으로 재사용한다.
 *  `cx,cy`는 마이크의 **시각적 중심**이 오는 자리 — 원본 좌표계에서 시각 중심이 앵커점보다
 *  40×scale 위에 있어 `anchorY`에서 보정한다. */
function micHoles(cx, cy, scale) {
  const anchorY = cy + 40 * scale
  const t = (x, y) => `${cx + (x - 512) * scale} ${anchorY + (y - 512) * scale}`
  return `
    <rect x="${cx - 58 * scale}" y="${anchorY - 216 * scale}" width="${116 * scale}" height="${204 * scale}" rx="${58 * scale}" fill="black"/>
    <path d="M ${t(400, 470)} A ${112 * scale} ${112 * scale} 0 0 0 ${t(624, 470)}" stroke="black" stroke-width="${26 * scale}" fill="none" stroke-linecap="round"/>
    <line x1="${cx}" y1="${anchorY + 66 * scale}" x2="${cx}" y2="${anchorY + 136 * scale}" stroke="black" stroke-width="${26 * scale}" stroke-linecap="round"/>
    <line x1="${cx - 74 * scale}" y1="${anchorY + 136 * scale}" x2="${cx + 74 * scale}" y2="${anchorY + 136 * scale}" stroke="black" stroke-width="${26 * scale}" stroke-linecap="round"/>
  `
}

function ART(mono = false) {
  void mono // 더 이상 분기 없음 — 위 주석 참고
  const { cx, cy, r, gap, micScale } = BADGE
  const gapR = r + gap
  const withHoles = (id, base, holes) => `
  <mask id="${id}"><rect width="1024" height="1024" fill="white"/>${holes}</mask>
  <g fill="${INK}" mask="url(#${id})">${base}</g>`
  return `<g transform="translate(${CENTER_DX} ${CENTER_DY})">
    ${withHoles('vv-folder-gap', `<path d="${FOLDER_PATH}"/>`, `<circle cx="${cx}" cy="${cy}" r="${gapR}" fill="black"/>`)}
    ${withHoles('vv-badge-mic', `<circle cx="${cx}" cy="${cy}" r="${r}"/>`, micHoles(cx, cy, micScale))}
  </g>`
}

/**
 * 적응형 아이콘 전경 축척.
 *
 * 108dp 캔버스에서 실제로 보이는 것은 가운데 72dp이고, 어떤 마스크(원·둥근사각·물방울)로
 * 잘려도 남는 안전 영역은 **지름 66dp 원**이다. 도안 정중앙(캔버스 중심 512,512 — 위 주석의
 * 의도적 상하 오프셋이 이미 `translate`에 반영돼 있으므로 CX/CY를 따로 둘 필요가 없다)에서
 * 가장 먼 점까지 거리가 그 반지름 33 안에 들어와야 모서리가 잘리지 않는다.
 *
 * 도안의 꼭짓점·배지 원주를 전부 좌표로 대조한 결과 가장 먼 점은 **배지 바깥 원주**다
 * (중심거리 222.0 + 반지름 140 ≈ 362.0), 그다음이 폴더 왼쪽 위 모서리(≈351.9).
 *   362.0 × 0.083 ≈ 30.0 < 33 ✓ (원본과 비슷한 여유폭)
 * 결과 폭은 572 × 0.083 = 47.5dp — 이전 도안과 거의 같은 시각적 크기다.
 */
const FG_SCALE = 0.083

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
    <g transform="translate(54 54) scale(${FG_SCALE}) translate(-512 -512)">${ART(mono)}</g>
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
      `<!-- 보이스저장소 앱 아이콘 : 폴더(보관·관리) + 마이크 배지(녹음). scripts/gen-app-icons.mjs 가 생성 -->\n` +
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
