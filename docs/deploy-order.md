# 보이스저장소 (VoiceVault) — 배포 작업절차서

> **이 프로젝트 배포의 정본.** 배포를 실행하기 전에 이 문서를 먼저 읽는다.
> 작성 2026-09-19 · 근거: VoiceVault 파일럿 실배포(`VoiceVault/docs/task-038-deploy-order.md`)와
> 워크스페이스 정본 [`dev-deploy-workflow.md`](../../docs/dev-deploy-workflow.md).
>
> | 문서 | 다루는 것 |
> |---|---|
> | [`../../docs/dev-deploy-workflow.md`](../../docs/dev-deploy-workflow.md) | 배포 **메커니즘** (스크립트·매니페스트·blue/green) |
> | [`../../docs/deployer-integration-procedure.md`](../../docs/deployer-integration-procedure.md) | 에이전트 **연계 정책**·게이트 |
> | **이 문서** | **이 프로젝트에서 실제로 무엇을 어떤 순서로 하는가** |
> | [`../deploy.yml`](../deploy.yml) | 이 프로젝트의 배포 매니페스트 |

---

## 0. 한 줄 요약

**맥에서 소스를 고치고 → 커밋·푸시하고 → `scripts/deploy.sh VoiceVault --yes` 한 번.**
그 뒤는 우분투가 알아서 한다 — 새 릴리스 디렉토리에 빌드하고, 헬스체크가 통과해야만
`current` 심볼릭 링크를 옮긴다. 빌드가 깨져도 운영은 이전 릴리스로 계속 서 있다.

```
맥: NAS 소스 편집 → npm run dev (:3008, sync-local 경유) → 브라우저 검증 → git push
                                          │
                                scripts/deploy.sh VoiceVault --yes  (SSH 한 번)
                                          ▼
우분투: 릴리스 전개 → 빌드 → 헬스체크 ─┬─ 통과 → current 전환 → 완료
                                       └─ 실패 → 자동 롤백 (운영 그대로)
```

> **현재 상태 (2026-09-19)**: ✅ **컷오버 완료** (2026-09-18, 릴리스 `20260918-234052-2c4d39b2`).
> 이 워크스페이스에서 blue/green 이 실제로 도는 **유일한 프로젝트**이자 나머지의 파일럿이다.
> 배포는 `scripts/deploy.sh VoiceVault` 로만 한다 — 종전의 `ssh → npm run build → pm2 reload` 는 **미러를 빌드할 뿐 운영에 반영되지 않는다.**

---

## 1. 🔴 선결 조건 — 해소 전에는 배포하지 않는다

컷오버는 끝났다. 다만 **이 프로젝트에만 있는 상시 제약 4가지**가 남아 있고,
전부 `deploy.yml` 주석에도 기록돼 있다.

| # | 항목 | 상태 |
|---|---|---|
| 1 | `$BASE/NFS -> /home/brownjeon/NFS` 심볼릭 링크가 **있어야 `npm ci` 가 된다** | 적용됨 (유지 필요) |
| 2 | Next 앱에 헬스 라우트가 없어 판정이 약하다 | 미해소 — developer 작업 |
| 3 | `db:migrate` 가 개발 전용이라 `--with-migrate` 가 거부된다 | 의도된 상태 |
| 4 | 롤백 리허설 | **이제 가능하다** — 2026-09-19 실측 결과 릴리스 2개 확보. 아직 연습은 안 했다 |

> **2026-09-19 실측 — 운영 루트는 이미 준비돼 있다.**
> `/home/brownjeon/apps/` 는 존재하고 현재 `voicevault/` 하나가 들어 있다.
> **프로젝트별 base 디렉토리는 사람이 만들 필요가 없다** — `release.sh` 가 첫 배포에서
> `git clone --mirror` 와 `mkdir -p "$BASE/shared"` 로 만든다.
> 사람이 미리 해야 하는 것은 **`shared/.env` 배치 하나뿐**이다(없으면 첫 배포가 의도적으로 실패한다).


### 1번 — `file:` 의존성과 NFS 심볼릭 링크

`package.json` 은 `@workspace/auth-oauth` 를 NFS 절대경로로 참조하지만
`package-lock.json` 이 그것을 **상대경로**(`../../NFS/homes/.../shared/auth-oauth`)로 굳혀 두었다.
그 상대경로는 lock 을 만든 디렉토리 깊이(`~/.node-local/voicevault`)에서만 맞는다.
릴리스 디렉토리는 한 단계 더 깊어 어긋나므로 `npm ci` 가 ENOENT 로 깨진다
(2026-09-18 첫 배포에서 실측 — 빌드 실패했고 운영은 영향받지 않았다).

**현재 조치**: 서버에 호환 심볼릭 링크를 둔다.

```
/home/brownjeon/apps/voicevault/NFS -> /home/brownjeon/NFS
```

`.npmrc` 의 `install-links=true` 덕분에 설치 후에는 실제 파일로 복사되므로
이 경로는 **설치 시점에만** 필요하고 런타임에는 필요 없다.
**근본 해결이 아니다** — 여러 프로젝트가 함께 쓰는 패키지라 레지스트리 게시나 저장소 편입은 팀 결정 사항이다.

### 2번 — 헬스 라우트가 없다

`src/app/api/` 아래에 health 가 없고 `/health` 는 whisper-service(8090)에만 있다.
`deploy.yml` 의 `health` 절을 비워 두어 pm2 상태로만 판정한다 — 크래시 루프는 잡지만
"떠 있는데 500" 은 못 잡는다. **배포 후 `/login`·`/api/auth/google`·whisper `/health` 를 직접 확인한다.**

### 4번 — 롤백 리허설이 남아 있다 (이제 조건은 갖춰졌다)

컷오버 시점에는 릴리스가 1개뿐이라 가드가 정상적으로 롤백을 거부했다.
**2026-09-19 확인 결과 릴리스가 2개가 됐고, 둘 다 새 ecosystem(`cwd: __dirname`)이다** —
즉 지금은 롤백이 정상 동작할 조건이다.

```
/home/brownjeon/apps/voicevault/releases/
  20260918-233433-4517f4ae     cwd: __dirname   ← 롤백 대상
  20260918-234052-2c4d39b2     cwd: __dirname   ← 현재 current
```

**아직 연습하지 않았다.** 롤백은 사고 났을 때 처음 쓰게 되는데, 그때 처음 돌려보면 늦다.
다만 리허설 자체가 운영을 한 판본 되돌리는 행위이므로 **사용자 승인을 받고** 수행한다(§9).

> ⚠️ 컷오버 **이전**에 만들어진 릴리스라면 옛 `ecosystem.config.js`(미러를 가리키는 cwd)를 담고 있어
> 그리로 롤백하면 재등록이 미러로 떨어져 실패한다. 위 둘은 해당하지 않음을 확인했다.

> **이 절에 미해소 항목이 하나라도 있으면 deployer 는 기동하지 않는다.**
> 배포하지 않고 "무엇이 남았는지"를 그대로 보고하는 것이 올바른 행동이다.

---

## 2. 배포 전 확인

```bash
cd /Volumes/homes/brownjeon/project/VoiceVault

# ① 배포되는 것은 작업본이 아니라 origin 의 ref 다. 푸시 안 된 커밋이 있으면 그게 빠진다.
git status -sb | head -1          # "[ahead N]" 이 보이면 N 개가 아직 origin 에 없다
git log --oneline origin/main..HEAD

# ② 브랜치 확인 — deploy.yml 의 source.ref 와 같아야 한다
git branch --show-current         # 기대: main

# ③ 커밋되지 않은 변경
git status --short | head
```

- `ahead` 가 0 이 아니면 **푸시하거나**, 올리지 않을 커밋이면 사용자에게 확인받는다.
  `deploy.sh` 가 경고하지만 `--yes` 로 넘기면 그 경고도 지나간다.
- QA(`verdict=PASS`, 결함 0건) 보고가 없으면 기동하지 않는다.

### whisper-service 는 배포 범위 밖이다

Python venv(`torch`·`pyannote` 등 **7.4GB**)는 릴리스마다 설치하지 않는다
(7.4GB × 5 릴리스 = 37GB). `~/.node-local/voicevault-whisper/venv` 를 공유 자원으로 계속 쓴다.

`requirements.txt` 가 바뀌면 **DB 마이그레이션과 동일한 등급의 별도 승인 작업**이다 —
롤백으로 되돌아가지 않는 공유 상태이기 때문이다. 배포가 자동으로 건드리지 않는다.

```bash
# 승인 후에만
~/.node-local/voicevault-whisper/venv/bin/pip install -r whisper-service/requirements.txt
```

`voicevault-whisper` 는 이번 변경에 포함되지 않았다면 **재기동하지 않는다** —
모델 로딩에 수십 초가 든다.

---

## 3. 배포 실행

```bash
# ① 계획만 확인 — SSH 하지 않는다. 대상 호스트·경로·ref 를 눈으로 본다
scripts/deploy.sh VoiceVault --dry-run

# ② 배포
scripts/deploy.sh VoiceVault --yes
```



> ⚠️ **`--with-migrate` 를 스스로 붙이지 않는다.** 개발과 운영이 같은 NAS MariaDB
> (`192.168.219.154:3306`)를 본다. blue/green 롤백은 **코드만** 되돌리므로 마이그레이션은
> 되돌아가지 않는다. 필요하다고 판단되면 그 사실만 보고하고 사용자 승인을 기다린다.

---

## 4. 결과 판정

스크립트는 마지막에 `RELEASE_RESULT <json>` 한 줄을 출력한다.
**출력 문구가 아니라 이 JSON 의 `status` 로 판정한다.**

| `status` | 운영 상태 | 다음 조치 |
|---|---|---|
| `ok` | 새 릴리스 | §5 배포 후 확인으로 |
| `build_failed` | **영향 없음** (current 불변) | 빌드 로그 발췌 → developer. 수정 후 Reviewer 부터 재순환 |
| `health_failed` | **이전 릴리스로 자동 롤백됨** | pm2 로그 발췌 → developer. 수정 후 Reviewer 부터 재순환 |
| `rolled_back` | 이전 릴리스 (수동 롤백) | 사용자 지시로만 발생 |
| `rollback_unhealthy` | 🔴 **비정상** | 즉시 에스컬레이션. **추가 배포 시도 금지** |

```bash
scripts/deploy.sh VoiceVault --status
scripts/deploy.sh VoiceVault --logs 100
```

---

## 5. 배포 후 확인 — 여기가 핵심

`status: ok` 는 "프로세스가 떴다" 는 뜻이지 "기능이 동작한다" 는 뜻이 아니다.
아래를 **실제로 열어서** 확인한다. 확인하지 않은 항목은 "미확인"이라고 그대로 적는다.

### 실화면 — 헬스 라우트가 없으므로 이것이 사실상 헬스체크다

- [ ] `https://voice.미라클펭귄.com/login` 이 렌더링되는가
- [ ] **Google 로그인이 정상 동작하는가** (`/api/auth/google`)
- [ ] 녹음 상세 화면이 뜨고 전사 결과가 보이는가
- [ ] 템플릿 분석 한 건이 정상 완료되는가
- [ ] whisper `/health` (127.0.0.1:8090) 가 200 인가

### 프로세스

```bash
scripts/deploy.sh VoiceVault --status
scripts/deploy.sh VoiceVault --logs 100
```

- [ ] **두 앱 모두** pm2 재시작 횟수가 늘지 않는가
- [ ] 로그에 기동 직후 예외·스택트레이스가 없는가

### ⚠️ Prisma 를 쓰는 프로젝트의 함정 — `generate` 가 조용히 실패한다

`prisma generate` 가 **구 스키마로 돌고도 `✔ Generated Prisma Client` 로 끝나는 경우**를
VoiceVault 에서 실측했다. 그 상태로 배포하면 신규 모델을 쓰는 기능이 500 으로 죽고,
로그만 봐서는 원인이 드러나지 않는다.

스키마를 바꾼 배포라면 배포 후 생성 결과를 직접 확인한다.

```bash
ssh home_ubuntu "grep -c '<신규모델 camelCase>' /home/brownjeon/apps/voicevault/current/node_modules/.prisma/client/index.d.ts"
# 0 이면 실패다 — 재배포하고 다시 확인한다
```

⚠️ `npx prisma` 를 쓰지 않는다 — `node_modules` 가 없는 곳에서 npx 가 레지스트리에서
Prisma RC 를 받아오려다 실패한다(맥에서 실측). 반드시 `node node_modules/.bin/prisma` 를 직접 호출한다.


---

## 6. 실패했을 때

### 롤백

```bash
scripts/deploy.sh VoiceVault --rollback      # 직전 릴리스로
scripts/deploy.sh VoiceVault --rollback 2    # 두 단계 전으로
```

`current` 심볼릭 링크를 되돌리고 pm2 를 reload 할 뿐이라 수 초면 끝난다.
**수동 롤백은 사용자 지시가 있을 때만** 한다 — 자동 롤백은 스크립트가 이미 한다.

> 🔴 **DB 마이그레이션은 되돌아가지 않는다.** 마이그레이션을 동반한 배포를 롤백하면
> 스키마와 코드가 어긋난 상태가 된다.
>
> ⚠️ **컷오버 직후 첫 롤백 주의.** 컷오버 이전에 만들어진 릴리스는 옛 `ecosystem.config.js`
> (미러·NFS 를 가리키는 cwd)를 담고 있다. 그리로 롤백하면 재등록이 옛 경로로 떨어져 실패한다.
> 새 ecosystem 으로 만든 릴리스가 2개 이상 쌓인 뒤에 롤백을 연습한다.

### 흔할 만한 실패와 원인

| 증상 | 원인 | 조치 |
|---|---|---|
| `SSH 접속 불가` | **포트가 22 가 아니다** (이 환경은 **993**) | `deploy.yml` 의 `target.port` 확인 |
| `shared 파일이 없다: .../shared/.env` | 첫 배포 전 `.env` 미배치 | `scp` 로 올린다 (§9) |
| `ref 를 찾을 수 없다` | 커밋이 origin 에 push 되지 않음 / 브랜치명 오기 | push 후 재시도. 이 프로젝트 기본 ref 는 `main` |
| 배포는 됐는데 **옛 코드가 돈다** | `ecosystem.config.js` 의 `cwd` 가 릴리스를 가리키지 않음 | `cwd: __dirname` 으로 고친 뒤 `pm2 delete` → 재배포 |
| `npm ci` ENOENT (`file:` 의존성) | lock 의 상대경로가 릴리스 깊이에서 어긋남 | §1 의 해당 선결 과제 참고 |
| 빌드는 맥에서 되는데 우분투에서 깨진다 | 네이티브 모듈·파일명 대소문자·경로 가정 | **코드가 환경을 가정한 것이다.** Reviewer 재순환 대상 |
| `배포가 이미 진행 중이다` | flock 점유 | 진행 중인 배포를 기다린다. 비정상 종료였다면 `$BASE/.deploy.lock` 확인 |
| `npm ci` ENOENT (`@workspace/auth-oauth`) | `$BASE/NFS` 심볼릭 링크 누락 | §1-1 참고 — 서버에 링크를 다시 만든다 |

---

## 7. 하지 말 것

- ❌ 우분투에 직접 ssh 해서 `pm2` / `git pull` / `npm run build` 조작 — 배포 경로는 하나다
- ❌ `--with-migrate` 자체 판단 사용
- ❌ 사용자 승인 없는 수동 `--rollback`
- ❌ QA PASS 없이 배포
- ❌ 운영 릴리스 디렉토리 직접 편집 — 다음 배포에 사라진다. 편집 대상은 NAS 소스뿐이다
- ❌ 실패를 "환경 문제"로 단정하고 같은 명령 재시도
- ❌ `voicevault-whisper` 를 범위 밖에서 재기동하지 않는다 (모델 재로딩 비용)
- ❌ Python venv 를 배포 중에 건드리지 않는다 — 별도 승인 작업이다
- ❌ `~/.node-local/voicevault/src/` 직접 편집 — 거기는 **맥 개발용 실행 미러**다. 다음 빌드 때 `rsync --delete` 로 덮인다

---

## 8. 보고 형식

**실측치만 적고, 확인하지 않은 항목은 "미확인"이라고 그대로 적는다.**

```
[배포 — 보이스저장소 (VoiceVault)]
- git log -1 / origin 대비 ahead:
- --dry-run 결과: (대상 호스트·경로·ref)
- RELEASE_RESULT: (JSON 원문 그대로)
- --status 결과: (current 릴리스·pm2·헬스)

[배포 후 확인]
- /login 렌더링: 예/아니오
- Google 로그인: 예/아니오
- 전사 결과 표시: 예/아니오
- whisper /health:
- 두 앱의 pm2 재시작 횟수 변화:

[이상 징후]
- 로그의 ERROR·스택트레이스:
- 그 밖에 예상과 달랐던 것:
```

> ⚠️ VoiceVault 파일럿에서 QA 에이전트 3인이 테스트를 실행하지 않은 채 "PASS·결함 0건"을
> 보고했고 전부 사실이 아니었다. 배포는 운영을 바꾸는 행동이라 같은 일이 벌어지면 피해가
> 즉시 사용자에게 간다. **돌리지 않은 것을 돌렸다고 적지 않는다.**

---

## 9. 최초 컷오버 절차 (1회성)

✅ **컷오버는 2026-09-18 에 완료됐다.** 이 절은 이력으로 남긴다.

- 릴리스: `20260918-234052-2c4d39b2` · `RELEASE_RESULT status: ok`
- `voicevault`·`voicevault-whisper` 두 pm2 앱 모두 `/home/brownjeon/apps/voicevault/releases/...` 에서 돈다
- 컷오버 과정에서 나온 함정은 워크스페이스 문서로 승격됐다 —
  [`../../docs/deploy-rollout-order.md`](../../docs/deploy-rollout-order.md) §4,
  원 기록은 [`task-038-deploy-order.md`](task-038-deploy-order.md)

### 남은 것 — 롤백 리허설 1회

```bash
scripts/deploy.sh VoiceVault --rollback     # 직전 릴리스로
scripts/deploy.sh VoiceVault --status       # 확인
scripts/deploy.sh VoiceVault --yes          # 최신으로 원복
```

릴리스 2개는 2026-09-19 기준 확보됐다(둘 다 `cwd: __dirname`). **사용자 승인을 받고** 수행한다.

---

## 10. 부록 — 경로·값 표

| 용도 | 값 |
|---|---|
| 편집 대상(유일한 SSOT) | `/Volumes/homes/brownjeon/project/VoiceVault` (맥) / `/home/brownjeon/NFS/homes/brownjeon/project/VoiceVault` (리눅스) |
| 맥 개발 실행 | `~/.node-local/voicevault/` — `.devmirror` 로 관리 |
| 운영 경로 | `/home/brownjeon/apps/voicevault/current` |
| 릴리스 보관 | `/home/brownjeon/apps/voicevault/releases/` (최근 5개) |
| 릴리스 간 유지 | `/home/brownjeon/apps/voicevault/shared/` |
| pm2 앱 | `voicevault` + `voicevault-whisper` (**2개**) |
| 포트 | 3008 (whisper 는 127.0.0.1:8090) |
| 헬스 | ⚠️ **Next 앱에 헬스 라우트 없음** — pm2 상태로만 판정. whisper 에만 `/health` 가 있다 |
| 운영 도메인 | https://voice.미라클펭귄.com |
| 저장소 / ref | Gitea `project_VoiceVault` / `main` |
| 우분투 호스트 | `home-dev-x600` `125.177.194.26` · **sshd 993 포트** |
| DB | `192.168.219.154:3306` — **개발과 운영이 공유** |
| 매니페스트 | [`../deploy.yml`](../deploy.yml) |
| 실행 주체 | [`../.claude/agents/deployer.md`](../.claude/agents/deployer.md) |
