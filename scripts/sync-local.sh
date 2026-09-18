#!/usr/bin/env bash
# node-local 실행 디렉토리 동기화 — package.json dev/build/start가 매번 먼저 호출한다.
#
# 왜 필요한가: node_modules를 NFS noexec 회피를 위해 ~/.node-local/voicevault/로 옮기고
# 심볼릭 링크했지만(이 스크립트 옆의 CLAUDE.md "빌드/실행" 절), Next.js 16의 Turbopack은
# `turbopack.root` 경계 밖으로 나가는 심볼릭 링크의 resolve를 거부한다 — 프로젝트 루트
# (NFS)에 심볼릭 링크된 node_modules만 두면 `next build`가 "Symlink [project]/node_modules
# is invalid, it points out of the filesystem root"로 즉시 실패한다(task-001 Developer
# 진행 기록에 실측 로그). TheThinker가 동일 문제를 이미 겪었고(그 프로젝트 `.npmrc` 주석
# 참고) 해법도 동일하다: `next` 프로세스 자체를 node_modules가 **진짜로 존재하는**
# node-local 디렉토리에서 실행한다.
#
# 따라서 이 스크립트가 소스(src/, public/, 설정 파일)를 node-local로 동기화한 뒤,
# package.json 스크립트가 `cd`로 그리로 이동해 next를 실행한다. NFS 쪽 `src/`가
# **유일한 편집 대상(source of truth)**이고, node-local 쪽은 실행 전용 미러다 — 이
# 스크립트가 매 dev/build/start 실행 전에 자동으로 미러를 갱신하므로 수동 동기화는
# 필요 없다.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_ROOT="$HOME/.node-local/voicevault"

mkdir -p "$LOCAL_ROOT"
rsync -a --delete "$PROJECT_ROOT/src/" "$LOCAL_ROOT/src/"
rsync -a --delete "$PROJECT_ROOT/public/" "$LOCAL_ROOT/public/"
# prisma 스키마도 미러한다 — 미러에서 `prisma generate`/`db push`/`db:seed`를 돌릴 때 필요하다.
# 이게 없어서 task-038 배포 때 미러의 schema.prisma가 신규 모델을 모르는 상태로 남아 있었다
# (배포 담당이 diff로 발견해 손으로 generate를 다시 돌렸다). TheMeal sync-local.sh와 동일.
if [ -d "$PROJECT_ROOT/prisma" ]; then
  rsync -a --delete "$PROJECT_ROOT/prisma/" "$LOCAL_ROOT/prisma/"
fi
cp "$PROJECT_ROOT/tsconfig.json" "$LOCAL_ROOT/tsconfig.json"
cp "$PROJECT_ROOT/next.config.ts" "$LOCAL_ROOT/next.config.ts"
cp "$PROJECT_ROOT/postcss.config.mjs" "$LOCAL_ROOT/postcss.config.mjs"
cp "$PROJECT_ROOT/eslint.config.mjs" "$LOCAL_ROOT/eslint.config.mjs"
cp "$PROJECT_ROOT/next-env.d.ts" "$LOCAL_ROOT/next-env.d.ts"
# task-039 — Capacitor 설정. `npx cap sync android`가 미러의 cwd에서 이 파일을 읽는다.
if [ -f "$PROJECT_ROOT/capacitor.config.ts" ]; then
  cp "$PROJECT_ROOT/capacitor.config.ts" "$LOCAL_ROOT/capacitor.config.ts"
fi

# task-039 — 안드로이드 프로젝트. NFS가 소스이고 **빌드는 미러에서만** 돈다(noexec).
#   · build/ ·.gradle/ 은 산출물이라 보내지 않는다 — 보내면 매 동기화마다 수백 MB가 오간다.
#   · local.properties 는 기계마다 다른 값(sdk.dir)이라 덮어쓰면 안 된다.
#   · .idea/ 는 IDE 로컬 상태.
#   · --delete 를 쓰되 위 셋은 지켜야 하므로 --filter 로 보호한다(P = protect).
# 반대 방향(미러 → NFS)은 이 스크립트가 하지 않는다. `npx cap add android`처럼 미러에서
# 파일이 생기는 작업 뒤에는 필요한 파일만 손으로 NFS에 되돌린다(task-039 §6).
if [ -d "$PROJECT_ROOT/android" ]; then
  rsync -a --delete \
    --exclude 'build/' --exclude '.gradle/' --exclude 'local.properties' --exclude '.idea/' \
    --filter 'P build/' --filter 'P .gradle/' --filter 'P local.properties' --filter 'P .idea/' \
    "$PROJECT_ROOT/android/" "$LOCAL_ROOT/android/"
fi
# task-002에서 jest(+@swc/jest) 도입 — alignSpeakers.ts 단위테스트를 node-local에서
# 돌리려면 설정 파일도 여기 있어야 한다(다른 루트 설정 파일과 동일 원칙).
cp "$PROJECT_ROOT/jest.config.js" "$LOCAL_ROOT/jest.config.js"

# task-037에서 `scripts/measure-sync-paths.ts`(동기 LLM 경로 실패율 실측 도구)를 정식 도구로
# 승격하면서 추가. 이 스크립트들은 `@/` alias를 쓰고 node_modules가 필요해 **미러 안에서**
# 돌아야 하는데, 여기서 옮겨주지 않으면 실행할 때마다 수동 `cp` 한 단계가 끼어든다(실제로
# task-037 진행 중에 그 단계가 문서에 박제될 뻔했다). src/·public/과 같은 원칙으로 동기화한다 —
# NFS 쪽 scripts/가 편집 대상이고 여기는 실행 전용 미러다.
rsync -a --delete "$PROJECT_ROOT/scripts/" "$LOCAL_ROOT/scripts/"

# package.json/.npmrc은 의존성이 바뀔 때만 갱신하면 되지만(→ `npm install`을 node-local에서
# 다시 돌려야 함), 매번 복사해도 비용이 작고 드리프트를 원천 차단하므로 함께 갱신한다.
# node_modules 자체는 절대 건드리지 않는다(npm install은 별도로 node-local에서 수행).
cp "$PROJECT_ROOT/package.json" "$LOCAL_ROOT/package.json"
[ -f "$PROJECT_ROOT/.npmrc" ] && cp "$PROJECT_ROOT/.npmrc" "$LOCAL_ROOT/.npmrc"

# .env는 NFS 쪽에만 둔다(커밋 금지 파일) — node-local에서 실행되는 next 프로세스가
# 이 값을 읽으려면 여기도 있어야 한다. 심볼릭 링크로 두면 두 곳에서 동일한 파일을
# 편집하는 걸 방지할 수 있다.
if [ -f "$PROJECT_ROOT/.env" ] && [ ! -e "$LOCAL_ROOT/.env" ]; then
  ln -s "$PROJECT_ROOT/.env" "$LOCAL_ROOT/.env"
fi

echo "[sync-local] $PROJECT_ROOT/{src,public,*.config.*} -> $LOCAL_ROOT 동기화 완료"
