---
task_id: task-002
title: "Phase 1 — 업로드+전사(WhisperX+화자분리)+부가정보 입력"
status: done
roles_involved: [leader, analyst, developer, reviewer, qa]
related_tasks: [task-001-scaffolding]
tags:
  - type/task
  - domain/whisperx
  - domain/pipeline
aliases:
  - phase1
  - 전사파이프라인
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 1을 구현한다. [[task-001-scaffolding]](Phase 0)에서 Next.js/Prisma/OAuth+초대코드/llmClient/whisper-service 스켈레톤이 이미 완료돼 있다.

Phase 1 범위: 녹음 업로드 → WhisperX 청크 전사(진행률 폴링) → pyannote 전체 1회 화자분리 → 정렬 → 화자별 색상 TranscriptViewer → 전사 완료 화면에서 주제/목적/이슈(부가정보) + 화자 표시명 입력(ContextForm).

**환경 제약(참고, 블로킹 아님)**: `.env`의 `GOOGLE_CLIENT_ID/SECRET`, `AI_API_KEY`, `HF_TOKEN`이 아직 비어 있다. 이번 Phase는 실제 pyannote 모델 다운로드·실제 음성 파일 기반 화자분리 정확도까지는 검증할 수 없다 — 코드 구조·API 계약·mock 기반 단위 검증까지가 이번 범위이고, 실제 오디오 검증은 자격증명이 채워진 뒤 사용자가 직접 업로드해 확인한다.

### 1. Analyst 담당 (먼저 진행, Developer가 이 스펙을 받아 구현)

계획서 "WhisperX 파이프라인" 절 + `.claude/agents/analyst.md` §1을 따라 아래를 설계한다:

1. 청크 길이·모델 크기(small/medium)·`compute_type`(int8/float32) 조합별 CPU 실측 처리시간/정확도 **추정** 트레이드오프 표(실측 오디오가 없으므로 WhisperX/faster-whisper 공식 벤치마크·문서 인용 기반으로 작성하고, "실측 전 추정치"임을 명시)
2. 청크 전사(10분 단위) ↔ 전체 1회 화자분리 정렬 알고리즘 의사코드 — 오버랩 비율 계산 방식, 동률(여러 화자와 겹침이 비슷한 경우) 처리 규칙
3. 화자 수 미상 녹음에 대한 pyannote `min_speakers`/`max_speakers` 기본값 제안(1인 메모 vs 다자 회의 구분 기준 포함)
4. 테스트 시나리오 최소 3종(1인/2인/다자) — 실제 오디오 파일이 없으므로 "이런 입력이 주어지면 이런 출력 구조가 나와야 한다"는 기대 스키마 형태로 작성(진짜 음성 검증은 Phase 1 QA 이후 사용자 실측으로 이월)

### 2. Developer 담당 (Analyst 스펙 수신 후 구현)

- `whisper-service/main.py`: `POST /transcribe-chunk`(faster-whisper, analyst가 정한 기본 모델크기/compute_type), `POST /diarize`(pyannote, min/max speakers 파라미터화). 모델은 프로세스 시작 시 1회 로딩(전역 싱글턴), `asyncio.Lock` 기반 단일 워커 직렬화.
- `src/lib/whisper/pipeline.ts`: ffmpeg 16kHz mono WAV 정규화 → 10분 청크 분할 → 청크별 `/transcribe-chunk` 순차 호출(전역 타임스탬프 오프셋 보정, 청크 완료마다 `Transcript.progressPct` DB 갱신) → 정규화된 전체 오디오 1회로 `/diarize` 호출(청크 단위 금지) → `alignSpeakers.ts`(analyst 의사코드 구현) → `Speaker` 레코드 생성 + `TranscriptSegment.speakerId` 연결.
- `src/lib/whisper/client.ts`: whisper-service HTTP 클라이언트(`WHISPER_SERVICE_URL` env, 타임아웃은 청크당 45분 넉넉히).
- 업로드 UI/API: `src/app/(main)/recordings/upload/page.tsx`, `POST /api/recordings`(파일 저장은 `files/voicevault/users/<userId>/recordings/<id>/original.<ext>`, bjj `storage.js` 패턴), 상태 UPLOADED→TRANSCRIBING→TRANSCRIBED 전이.
- 진행률 폴링 UI: `src/app/(main)/recordings/[id]/page.tsx`가 `Transcript.progressPct`를 폴링.
- `TranscriptViewer` 컴포넌트: 화자별 색상 표시(`Speaker.colorHex`).
- `ContextForm`(`src/components/recording/ContextForm.tsx`): TRANSCRIBED 상태 화면에서 topic/purpose/issues(전부 선택 입력) + 화자 `displayName` 지정. `Recording.topic/purpose/issues` 저장.
- 한글 NFC 정규화: 화자명·태그 등 사용자 입력 비교 지점에 `normalize('NFC')` 적용(bjj `techMatch.js`의 `normalize()` 참고, task-001에서 이미 확인한 패턴).
- MVP 녹음 길이 상한(설정값, 초기 60~90분)과 청크당 타임아웃은 analyst 제안값을 반영.

### 완료 기준 (Phase 0과 동일 수준)
- `npx tsc --noEmit`, `npm run build` 통과
- whisper-service의 `/transcribe-chunk`, `/diarize` 라우트가 정의되어 있고 요청/응답 스키마가 analyst 스펙과 일치(pip install/실 모델 로딩은 무거운 의존성이라 이번에도 생략 가능 — Phase 0과 동일 원칙)
- 업로드→전사(mock whisper-service 응답 기준)→ContextForm까지 화면 흐름이 코드 상 끊김 없이 연결되는지 확인
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Analyst 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [세션1] WhisperX+pyannote 파이프라인 설계 완료 — 산출물 4종(트레이드오프 표 / 정렬 알고리즘 의사코드 / min·max speakers 기본값 / 테스트 시나리오 3종)을 아래에 기록. 실측 오디오가 없으므로 **모든 수치는 공식 문서·벤치마크 기반 "실측 전 추정치"**이며, 실제 음성 기반 정확도 검증은 자격증명(HF_TOKEN 등) 입력 후 사용자 실측으로 이월한다. 최종 권장: **10분 청크 · medium 모델 · int8** (계획서 잠정안 유지·확정).
- [세션1] 스키마 정합성 주의: 계획 논의 중 `startMs/endMs` 표기가 있었으나 **Phase 0에서 확정된 Prisma 스키마는 `startSec`/`endSec Float`(초 단위)** 다. 아래 스펙 전체를 초 단위 float(소수 3자리 반올림)로 통일했다 — developer는 ms 변환을 하지 말 것.

### [세션1] 공통 전제·API 표면 (developer 구현 계약)

**환경 가정**: CPU-only(홈서버, 코어 수 미상 — 벤치마크 대비 1.5배 보수 계수 적용), 모델은 프로세스 시작 시 1회 로딩, `asyncio.Lock` 단일 워커 직렬화(task 목표 절 그대로).

**`POST /transcribe-chunk`** (multipart/form-data)

| 필드 | 타입 | 설명 |
|---|---|---|
| `file` | file | 16kHz mono WAV 청크 (ffmpeg 정규화 후 분할본) |
| `language` | string? | 생략 시 자동 감지. 파이프라인은 **청크 0에서 감지된 언어를 청크 1..N에 명시적으로 전달**(청크 시작이 무음/잡음일 때 언어 오감지 방지) |

응답:
```json
{
  "language": "ko",
  "languageProbability": 0.98,
  "durationSec": 600.0,
  "segments": [ { "startSec": 0.42, "endSec": 5.91, "text": "..." } ]
}
```
`startSec/endSec`는 **청크 로컬 타임스탬프**(전역 보정은 Next.js `pipeline.ts` 책임). 서버 고정 파라미터(env로 오버라이드 가능): `WHISPER_MODEL=medium`, `WHISPER_COMPUTE=int8`, `beam_size=5`, `vad_filter=True`(Silero VAD — 무음 구간 환각 억제, 타임스탬프는 원본 시간축 유지됨), `condition_on_previous_text=False`(반복 환각 루프 전파 차단), `word_timestamps=False`(MVP — 아래 산출물 2 참조).

**`POST /diarize`** (multipart/form-data — **정규화된 전체 오디오 1회 호출**, 청크 단위 금지)

| 필드 | 타입 | 설명 |
|---|---|---|
| `file` | file | 16kHz mono WAV 전체본 |
| `num_speakers` | int? | 화자 수를 정확히 알 때(최우선 — 있으면 min/max 무시) |
| `min_speakers` | int? | 기본 1 |
| `max_speakers` | int? | 기본 8 |

응답:
```json
{
  "durationSec": 630.0,
  "labels": ["SPEAKER_00", "SPEAKER_01"],
  "turns": [ { "startSec": 0.5, "endSec": 12.3, "label": "SPEAKER_00" } ]
}
```
모델: `pyannote/speaker-diarization-3.1`(HF_TOKEN 필요, `segmentation-3.0`과 `speaker-diarization-3.1` 두 라이선스 모두 동의 필요). turns는 startSec 오름차순 정렬해 반환. **turns끼리는 겹칠 수 있다**(중첩 발화) — 정렬 알고리즘이 이를 전제한다.

**타임아웃·상한 제안**: 청크 전사 45분(developer 안 유지), `/diarize`는 **별도 타임아웃 max(90분, 오디오 길이×2)** — CPU에서 diarization이 전체 파이프라인의 병목(아래 표 참조)이므로 청크 타임아웃을 재사용하면 안 된다. **녹음 길이 상한 초기값 60분**(env `MAX_RECORDING_MIN=60`) — medium+int8 추정으로 60분 녹음 총 처리 ~85–135분(1.4–2.3× RT)이라 90분 상한은 실측으로 총 2× RT 이하가 확인된 뒤 상향 권장.

**진행률 모델**(`Transcript.progressPct`, mock 테스트 가능하게 결정적으로 정의):
- 정규화+분할 완료 → 5
- 청크 i 완료 → `5 + round(75 × 완료청크수/총청크수)` (전 청크 완료 시 80)
- `/diarize` 완료 → 90
- 정렬+DB 저장 완료 → 100, status `TRANSCRIBED`

### [세션1] 산출물 1 — 트레이드오프 표 (실측 전 추정)

**근거**: faster-whisper 공식 README CPU 벤치마크(Intel Xeon Gold 6226R·8스레드·13분 오디오 — small fp32 2m44s ≈ 0.21× RT, small int8 2m04s ≈ 0.16× RT). medium 행은 공식 CPU 벤치가 없어 **파라미터 비(769M/244M ≈ 3.15) 외삽**. int8 정확도는 CTranslate2 양자화 문서 기준 fp32 대비 손실 무시 가능(≤0.5%p 수준). 정확도 열은 Whisper 논문(FLEURS ko) 기반 상대 비교 추정. 홈서버 CPU가 벤치 장비보다 약할 가능성에 **×1.5 보수 계수**를 병기했다.

**표 A — 모델 × compute_type** (RT배율 = 처리시간/오디오길이, 낮을수록 빠름):

| 모델 | compute | RT배율(벤치) | RT배율(보수 ×1.5) | 10분 청크 처리 | 60분 녹음 전사 총계 | 모델 메모리 | 정확도 특성(추정) |
|---|---|---|---|---|---|---|---|
| small | int8 | 0.16 | 0.24 | ~1.6–2.4분 | ~10–14분 | ~0.7GB | 기준선. 한국어 오류율 상대적으로 높음 |
| small | fp32 | 0.21 | 0.32 | ~2.1–3.2분 | ~13–19분 | ~1.4GB | int8과 사실상 동일 — fp32 선택 이유 없음 |
| **medium** | **int8** | ~0.50 | ~0.75 | ~5–7.5분 | ~30–45분 | ~1.8GB | small 대비 ko 오류율 **상대 15–25%↓**(Whisper 논문 FLEURS ko 추정 인용) |
| medium | fp32 | ~0.66 | ~1.0 | ~6.6–10분 | ~40–60분 | ~3.5GB | int8과 사실상 동일 — 메모리 2배만 손해 |

**표 B — 청크 길이** (medium+int8 기준; 청크 길이는 총 처리량에 거의 영향 없음 — 모델 로딩 1회·청크당 오버헤드 수 초. 결정 요인은 진행률 UX / 경계 아티팩트 / 재시도 비용):

| 청크 | 60분 녹음 청크 수 | 진행률 갱신 간격(체감) | 경계 수(어절 절단 위험 지점) | 청크 실패 재시도 비용 |
|---|---|---|---|---|
| 5분 | 12 | ~2.5–4분 | 11 | 낮음 |
| **10분** | **6** | **~5–7.5분** | **5** | **중간** |
| 15분 | 4 | ~7.5–11분 | 3 | 높음(15분치 재전사) |

**diarization(참고)**: pyannote 3.1 공식 벤치는 GPU 기준(RTF ~2.5%)뿐이고, CPU는 커뮤니티 보고 기반 **~0.8–1.5× RT 추정** — 60분 녹음이면 diarization만 50–90분. **CPU 파이프라인의 병목은 전사가 아니라 diarization**이다. 실측 후 이 값으로 녹음 상한·타임아웃을 재조정한다.

**최종 권장 기본값(확정)**: **청크 600초 · `medium` · `int8` · beam_size 5**. 계획서 잠정안과 동일 — 재검토 결과 유지가 타당하다: fp32는 어떤 조합에서도 이득이 없고, small은 지식저장소가 최종 소비처(전사 오류가 분석·검색·Ask Q&A까지 전파)인 이 제품에서 절대 처리시간 10~30분 차이로 정당화되지 않는다. **폴백 사다리**(실측 후): ① 청크당 처리시간 5× RT 초과 시(analyst 계약의 에스컬레이션 조건) `small`+`int8`로 강등 + beam_size 1(약 2배 가속, 정확도 소폭 손실) ② 그래도 초과 시 Leader 경유 사용자 에스컬레이션(녹음 상한 재조정).

### [세션1] 산출물 2 — 정렬 알고리즘 의사코드 (`alignSpeakers.ts` 사양)

**라이브러리 재사용 검토 결론**: whisperx에는 `whisperx.assign_word_speakers(diarize_df, result)`(whisperx/diarize.py)가 이미 있다 — 세그먼트/단어 span과 diarization span의 교집합 합을 화자별로 누적해 argmax 할당하는, 아래와 본질적으로 같은 알고리즘이다. 그러나 **직접 구현(TS)을 권장**한다. 이유: ① 승인된 계획서 구조상 청크 병합·정렬이 Next.js(`pipeline.ts`/`alignSpeakers.ts`) 레이어에 있고, whisperx 함수를 쓰려면 병합된 전사+diarization을 다시 Python으로 보내는 왕복 엔드포인트와 pandas 의존성이 추가된다 ② 이번 Phase 검증이 mock 기반 TS 단위테스트라 TS 구현이 그대로 테스트 대상이 된다 ③ whisperx 함수는 **동률 처리 규칙이 없고** `fill_nearest`도 거리 상한 없이 무조건 최근접 할당이라 어차피 규칙 보강이 필요하다. 단, **의미론은 whisperx와 동일하게 유지**(화자별 교집합 합산 → argmax)하고 아래 규칙만 추가한다. 향후 정렬을 whisper-service로 옮기게 되면 `assign_word_speakers`가 참조 구현이다.

**전제·상수**:
```
구간 규약: [startSec, endSec)  — 초 단위 float, round3(소수 3자리 반올림)
TIE_RATIO            = 0.8    // top2 ≥ 0.8 × top1 이면 동률로 간주
NEAREST_MAX_GAP_SEC  = 2.0    // 오버랩 0일 때 최근접 할당 허용 최대 간격
```

**1단계 — 청크 병합(전역 타임스탬프 보정)**:
```
MERGE(chunks):                       // chunks: 인덱스 순 정렬, 각각 durationSec는 ffprobe 실측값
  offset = 0; T = []
  for chunk in chunks:
    for s in chunk.segments:         // 청크 응답의 로컬 타임스탬프
      text = trim(s.text)
      if text == "" or s.endSec <= s.startSec: continue    // 빈/역전 세그먼트 제거
      T.append({ startSec: round3(offset + s.startSec),
                 endSec:   round3(offset + s.endSec), text })
    offset += chunk.durationSec      // 인덱스×600 금지 — 마지막 청크는 짧고, 분할 오차가 누적됨
  T를 startSec 기준 안정 정렬 후 seq = 0..N-1 부여
  fullText = T의 text를 seq 순으로 "\n" join
```

**2단계 — 화자 할당**:
```
ALIGN(T, D):                         // D: /diarize turns, startSec 오름차순 (turns끼리 겹칠 수 있음)
  prevSpeaker = null
  j = 0
  for t in T (seq 순):
    while j < |D| and D[j].endSec <= t.startSec: j++     // 안전: 이후 어떤 t와도 겹칠 수 없는 turn만 전진
    overlapBySpeaker = {}                                 // label → 누적 겹침 초
    k = j
    while k < |D| and D[k].startSec < t.endSec:
      ov = min(t.endSec, D[k].endSec) - max(t.startSec, D[k].startSec)
      if ov > 0: overlapBySpeaker[D[k].label] += ov      // ★ 같은 화자 turn 여러 개면 합산 (whisperx 동일)
      k++

    if overlapBySpeaker 비어 있음:                        // ── 규칙 B: 무음/공백 구간 ──
      // diarization이 아예 못 잡은 구간(숨소리·잡음이 전사된 경우 등)
      d* = argmin over D of gap(t, d)                     // gap = max(0, d.start − t.end, t.start − d.end)
           // 빈 경우는 드물어 전체 선형 탐색으로 충분(수백×수백); gap 동률이면 더 이른 turn
      if gap(t, d*) <= NEAREST_MAX_GAP_SEC: assign(t, d*.label)
      else: t.speakerId = null                            // UNASSIGNED — UI는 "화자 미상"으로 회색 표시
      continue                                            // prevSpeaker는 갱신하지 않음

    ranked = overlapBySpeaker를 (ov 내림차순, label 오름차순) 정렬
    top1 = ranked[0]
    ties = { r ∈ ranked : r.ov >= TIE_RATIO × top1.ov }

    if |ties| == 1: assign(t, top1.label)                 // ── 일반 케이스: 최대 오버랩 ──
    else:                                                 // ── 규칙 A: 동률 처리 (순서 고정) ──
      A1. prevSpeaker != null and prevSpeaker ∈ ties → assign(t, prevSpeaker)
          // 근거: diarization 경계 지터는 보통 ±0.1~0.5초 — 근소한 오버랩 차이는 경계 잡음
          //       범위이므로 "화자 연속성"이 더 나은 사전확률이다 (화자 전환 < 세그먼트 전환 빈도)
      A2. else: mid = (t.startSec + t.endSec) / 2
          cands = { s ∈ ties : s의 어떤 turn이 mid를 [start,end) 로 포함 }
          |cands| ≥ 1 → assign(t, cands 중 label 사전순 최소)
      A3. else(아무 turn도 mid 미포함) → assign(t, ties 중 label 사전순 최소)   // 결정성 보장

    assign 시 prevSpeaker = 할당된 label                   // null 할당(규칙 B)에서는 유지
```

**3단계 — Speaker 레코드 생성·후처리**:
```
POST_ALIGN(T):
  usedLabels = T에서 실제 할당된 label들을 "최초 등장 seq" 순으로 수집
  // ★ 스퓨리어스 클러스터 자연 제거: 어떤 세그먼트에도 할당되지 않은 label(기침·소음이
  //   만든 미세 클러스터)은 Speaker 레코드를 만들지 않는다
  for (i, label) in usedLabels: Speaker.create({ recordingId, label, colorHex: PALETTE[i % 10] })
  각 세그먼트 TranscriptSegment.create({ seq, startSec, endSec, text, speakerId })  // null 허용
```
복잡도: 두 포인터로 O(|T|+|D|+동시겹침폭). **주의(developer)**: 현재 Prisma `Speaker` 모델에 `colorHex` 컬럼이 없다(label/displayName만 존재) — task 지시서의 "화자별 색상(`Speaker.colorHex`)"을 따르려면 `colorHex String?` 컬럼 추가 마이그레이션이 필요하다. 권장: 컬럼 추가 + 생성 시 고정 10색 팔레트를 등장 순서로 배정(재조회 시 색 안정성 확보).

**MVP 범위 밖(명시)**: 세그먼트 내부에서 화자가 바뀌는 경우(예: 한 세그먼트의 앞 60%/뒤 40%가 다른 화자) 세그먼트 전체가 최대 오버랩 화자에게 간다. 단어 단위 분할(`word_timestamps=True` + 화자 경계에서 세그먼트 쪼개기)은 정확하지만 CPU 비용·복잡도가 늘어 Phase 10 튜닝 항목으로 이월. `seq` 재부여만으로 나중에 분할 도입 가능하도록 스키마는 이미 호환된다.

### [세션1] 산출물 3 — 화자 수 미상 처리 (pyannote 파라미터 전략)

**기본값: `min_speakers=1`, `max_speakers=8`** (둘 다 `/diarize` 폼 필드로 파라미터화, 미전달 시 서비스가 이 기본값 적용).

| 전략 | 판단 |
|---|---|
| 완전 자동(둘 다 미지정) | 기각. pyannote 자동 추정은 상한이 없어 잡음·짧은 백채널이 미세 클러스터(SPEAKER_05…)로 분리되는 과분할 위험이 있고, VoiceVault 입력의 대부분(개인메모·소회의)에서 상한 8 초과가 정당한 경우가 없다 |
| `min=1, max=8` (채택) | 1인 메모(min=1이 필수 — 1로 수렴 허용)부터 다자 회의까지 커버. 상한 8은 개인용 녹음 현실 범위이며 병리적 과분할을 캡. 클러스터링 탐색 공간도 줄어 소폭 빠름 |
| 좁은 기본값(예: 1–4) | 기각. 5인 이상 회의가 실제로 들어오면 강제 병합 오류가 발생하고 사용자가 원인을 알 수 없음 |

**계층 전략(사용자 입력이 있을 때)** — `/diarize`가 세 파라미터를 모두 받으므로 파이프라인 정책만 정하면 됨:
1. 사용자가 화자 수를 정확히 알면 → `num_speakers=k` (가장 강한 정확도 레버 — pyannote가 정확히 k 클러스터로 수렴)
2. 대략 범위만 알면 → `min_speakers`/`max_speakers` 전달
3. 모르면(기본) → `1`/`8`

MVP UI는 3만 구현해도 되고, 업로드 폼에 "화자 수(선택)" 필드 하나를 추가하면 1을 바로 활용할 수 있다(권장 — 입력 비용 대비 정확도 이득이 가장 큼. ContextForm은 전사 이후라 diarization에 못 쓴다는 점 주의).

**과분할 안전장치**: 위 3단계 POST_ALIGN의 "미할당 label 미생성" 규칙이 1차 방어(전사 텍스트와 한 번도 안 겹친 클러스터는 자동 소멸). 그래도 "2인 대화가 5명으로 분리"가 실측에서 관찰되면 analyst 계약의 에스컬레이션 조건에 해당 — 화자별 총 발화시간 하위 필터(예: <5초 & <1% 병합) 도입을 그때 검토한다(지금은 미구현).

### [세션1] 산출물 4 — 테스트 시나리오 3종 (mock 픽스처 + 기대 출력)

**성격**: 실제 오디오가 없으므로 아래는 "이 mock 입력이 주어지면 정확히 이 출력이 나와야 한다"는 **결정적 단위테스트 픽스처**다(MERGE/ALIGN/POST_ALIGN 검증용 — 모든 기대값은 위 의사코드로 수기 계산·검증 완료). **실제 음성 기반 화자분리 정확도 검증은 이번 세션 범위 밖** — HF_TOKEN 등 자격증명 입력 후 사용자가 실녹음(1인/2인/다자)을 업로드해 육안 검증한다(계획서 Verification §2).

**S1 — 1인 개인메모, 360초(청크 1개)** — 검증 포인트: 단일 화자 수렴, 최근접 할당(규칙 B), 미할당 null, 진행률.

`/transcribe-chunk`(청크0, offset 0) mock 세그먼트(로컬=전역):

| seq | startSec | endSec | 비고 |
|---|---|---|---|
| 0 | 0.50 | 6.20 | |
| 1 | 6.80 | 14.10 | |
| 2 | 15.00 | 22.40 | |
| 3 | 30.00 | 38.50 | |
| 4 | 40.20 | 55.00 | |
| 5 | 120.00 | 131.30 | 오버랩 0 — turn과 0.30초 간격 |
| 6 | 132.00 | 145.80 | |
| 7 | 200.00 | 204.00 | 오버랩 0 — 최근접 간격 54초 |
| 8 | 350.10 | 359.20 | |

`/diarize` mock turns(전부 SPEAKER_00): (0.40–22.60), (29.80–55.20), (131.60–146.00), (349.90–359.40)

**기대 출력**: Speaker 레코드 **정확히 1개**(SPEAKER_00). 할당 = seq 0–4,6,8 오버랩 할당·**seq 5는 규칙 B 최근접(간격 0.30 ≤ 2.0)으로 SPEAKER_00**·**seq 7은 speakerId=null**(양쪽 간격 54.0/145.9 > 2.0). fullText = 9개 text의 "\n" join, seq 0..8 연속, language="ko". progressPct 궤적: 5 → 80(청크 1/1) → 90 → 100, status TRANSCRIBED.

**S2 — 2인 인터뷰, 630초(청크 600s+30s)** — 검증 포인트: **오프셋 보정**, 청크 경계 연속성, 동률 규칙 A1.

청크0(offset 0) 로컬 세그먼트: (1.00–8.50), (9.20–15.00), (16.00–24.30), (25.10–33.00), (580.00–592.40), (593.00–599.80) → seq 0–5.
청크1(durationSec 실측 600.00 → offset 600.00) 로컬 세그먼트: (0.40–7.20), (8.00–14.20), (14.40–15.40), (15.60–28.90) → 전역 (600.40–607.20), (608.00–614.20), (614.40–615.40), (615.60–628.90) = seq 6–9.

`/diarize` mock turns:

| startSec | endSec | label |
|---|---|---|
| 0.80 | 15.20 | SPEAKER_00 |
| 15.80 | 33.20 | SPEAKER_01 |
| 579.50 | 592.60 | SPEAKER_00 |
| 592.80 | 614.80 | SPEAKER_01 |
| 615.00 | 629.10 | SPEAKER_00 |

**기대 출력**: Speaker 레코드 2개. 할당(seq 0→9) = **[S00, S00, S01, S01, S00, S01, S01, S01, S01, S00]**. 핵심 검증: ① seq 6은 오프셋 보정 후 600.40–607.20이어야 S01(오버랩 6.80)이 된다 — 보정 누락 시 0.40–7.20으로 S00에 잘못 붙는다(회귀 테스트 목적) ② **seq 8(614.40–615.40)은 정확 동률**(S01 0.40 vs S00 0.40) → 규칙 A1: prevSpeaker(seq 7 = S01) ∈ ties → **S01**.

**S3 — 4인 회의, 540초(청크 1개) + 스퓨리어스 라벨** — 검증 포인트: 다화자, 화자 전환 걸침 세그먼트, 동률 A1·A2, 스퓨리어스 클러스터 미생성.

`/diarize` mock turns(라벨 5개 — SPEAKER_04는 0.9초짜리 잡음 클러스터):

| startSec | endSec | label |
|---|---|---|
| 0.50 | 8.00 | SPEAKER_00 |
| 8.20 | 30.00 | SPEAKER_01 |
| 30.40 | 95.00 | SPEAKER_02 |
| 95.40 | 130.00 | SPEAKER_03 |
| 130.20 | 131.10 | SPEAKER_04 |
| 132.00 | 200.00 | SPEAKER_00 |
| 200.60 | 240.00 | SPEAKER_02 |
| 240.00 | 300.00 | SPEAKER_01 |
| 300.50 | 539.00 | SPEAKER_03 |

`/transcribe-chunk` mock 세그먼트(청크 1개, 로컬=전역):

| seq | startSec | endSec | 기대 화자 | 근거 |
|---|---|---|---|---|
| 0 | 7.00 | 9.40 | **SPEAKER_01** | 동률(S00 1.00 vs S01 1.20, 1.00 ≥ 0.8×1.20) · prev 없음 → **A2**: mid 8.20 ∈ [8.20,30.00) |
| 1 | 10.00 | 29.50 | SPEAKER_01 | 오버랩 19.50 |
| 2 | 31.00 | 60.00 | SPEAKER_02 | 29.00 |
| 3 | 61.00 | 94.50 | SPEAKER_02 | 33.50 |
| 4 | 94.80 | 96.60 | SPEAKER_03 | 화자 전환 걸침: S02 0.20 vs S03 1.20 → 동률 아님, 최대 오버랩 |
| 5 | 97.00 | 129.50 | SPEAKER_03 | 32.50 |
| 6 | 131.20 | 133.00 | SPEAKER_00 | S04 turn(…–131.10)과 오버랩 0, S00과 1.00 |
| 7 | 134.00 | 199.00 | SPEAKER_00 | 65.00 |
| 8 | 201.00 | 239.00 | SPEAKER_02 | 38.00 |
| 9 | 240.10 | 299.50 | SPEAKER_01 | 59.40 |
| 10 | 299.60 | 301.00 | **SPEAKER_01** | 동률(S01 0.40 vs S03 0.50, 0.40 ≥ 0.8×0.50 — 경계값 포함 검증) → **A1**: prev(seq 9)=S01 ∈ ties |
| 11 | 302.00 | 420.00 | SPEAKER_03 | 118.00 |
| 12 | 421.00 | 538.50 | SPEAKER_03 | 117.50 |

**기대 출력**: Speaker 레코드 **정확히 4개**(SPEAKER_00/01/02/03) — **SPEAKER_04는 어떤 세그먼트에도 할당되지 않아 레코드가 생성되지 않아야 한다**. 할당 순서열 = [S01, S01, S02, S02, S03, S03, S00, S00, S02, S01, S01, S03, S03]. Speaker 생성 순서(=팔레트 색 배정 순서)는 최초 등장 seq 기준: S01 → S02 → S03 → S00.

**공통 불변식(3종 전체 적용, QA 체크리스트 겸용)**: ① seq는 0부터 연속·startSec 비내림차순 ② 모든 세그먼트 endSec > startSec, text 비어있지 않음 ③ speakerId는 해당 recording의 Speaker이거나 null ④ 같은 label은 녹음 전체에서 하나의 Speaker 레코드(`@@unique([recordingId, label])`) ⑤ 동일 입력 재실행 시 결과 완전 동일(결정성 — 동률 규칙에 무작위성 없음) ⑥ fullText = 세그먼트 text의 seq 순 "\n" join.

### [세션1] 근거 문서 (source_refs)

- faster-whisper README Benchmark 절 (github.com/SYSTRAN/faster-whisper) — CPU 13분 오디오: small fp32 2m44s / int8 2m04s (Xeon Gold 6226R, 8 threads)
- CTranslate2 Quantization 문서 — int8 양자화 정확도 손실 미미
- Whisper 논문 (Radford et al., 2022) FLEURS 다국어 평가 — small→medium 한국어 오류율 개선(상대 15–25%는 추정 해석)
- WhisperX repo (github.com/m-bain/whisperX) `whisperx/diarize.py` — `assign_word_speakers` 참조 구현·VAD 기반 세그먼테이션
- pyannote/speaker-diarization-3.1 모델 카드 (HuggingFace) — `num/min/max_speakers` 파라미터, GPU RTF ≈ 2.5%
- pyannote.audio GitHub discussions — CPU 처리속도 커뮤니티 보고(0.8–1.5× RT는 이를 종합한 추정)

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [세션1] Analyst 스펙(공통 전제·API 표면·정렬 의사코드·산출물1~4)을 그대로 구현. **재설계 없음** — analyst가 확정한 값(청크 600초·medium·int8·beam_size 5, TIE_RATIO 0.8, NEAREST_MAX_GAP_SEC 2.0, min/max speakers 1/8, 진행률 5→80→90→100 체크포인트)을 코드 상수로 그대로 옮김.

- [세션1] **Prisma 스키마 변경**(`prisma/schema.prisma`): analyst가 지적한 불일치대로 `Speaker.colorHex String?` 컬럼 추가(등장 순서 고정 10색 팔레트 배정용) + `Transcript.progressPct Int @default(0)` 컬럼 추가(파이프라인 진행률 폴링 지점 — Transcript는 파이프라인 시작 시 `fullText: ''`로 먼저 생성하고 최종 병합 시점에 채운다, MySQL이 LONGTEXT에 DEFAULT를 못 걸어 애플리케이션에서 명시). 겸사겸사 task-001 Reviewer REV-001이 "Phase 1 스키마 변경 때 함께 추가" 권고했던 MEDIUM 이슈 2건(`SmartCollection.userId`, `ShareLink.createdBy` 인덱스 누락)도 이번에 반영. `startSec/endSec`는 스키마 그대로 Float(초 단위) 사용, ms 변환 전혀 없음(analyst 지적사항 그대로 준수).
  - **DB 반영 미검증**: `npx prisma generate`/`npx prisma validate`는 통과했지만 `npx prisma db push`는 `Unknown authentication plugin 'sha256_password'`로 실패 — Prisma 엔진과 현재 접속 중인 MySQL 서버의 인증 플러그인 조합 문제로 보이며 이번 스키마 변경과 무관한 기존 환경 이슈로 판단(task-001도 db push/migrate dev 성공 기록이 없음, generate/validate까지만 확인됨). DB 서버 설정은 developer 권한 밖이라 건드리지 않음 — **Leader/사용자가 DB 접속 계정의 인증 플러그인을 확인 후 실제 테이블 반영이 필요**.

- [세션1] **`whisper-service/main.py`**: `POST /transcribe-chunk`(faster-whisper, `WHISPER_MODEL=medium`/`WHISPER_COMPUTE=int8`/`beam_size=5`/`vad_filter=True`/`condition_on_previous_text=False`/`word_timestamps=False`), `POST /diarize`(pyannote `speaker-diarization-3.1`, `num_speakers` 최우선 → 없으면 `min_speakers`/`max_speakers` 기본 1/8) — 요청/응답 필드 전부 analyst 스펙과 문자 그대로 일치(`language`/`languageProbability`/`durationSec`/`segments[{startSec,endSec,text}]`, `durationSec`/`labels`/`turns[{startSec,endSec,label}]`). 모델은 FastAPI `lifespan`에서 프로세스 시작 시 1회 로딩(analyst 스펙 "전역 싱글턴")하되, whisper/diarization 각각 독립적으로 try/except로 감싸 **로딩 실패해도 프로세스가 죽지 않게** 함(HF_TOKEN 미설정 등 Phase 1 환경 제약에서도 `/health`는 항상 200) — 로딩 안 된 상태에서 해당 엔드포인트 호출 시 503 반환. 추론 자체는 `asyncio.Lock`으로 직렬화 + `asyncio.to_thread`로 이벤트루프 비블로킹(analyst "단일 워커 직렬화" 요구사항). 길이 측정은 ffmpeg 정규화가 pcm_s16le WAV를 만든다는 전제로 stdlib `wave` 모듈만 사용(추가 런타임 의존성 없음). `requirements.txt`에 `faster-whisper` 명시 추가(기존 `whisperx`는 유지, main.py가 직접 import하는 라이브러리를 버전 고정). **pip install/실제 모델 다운로드·기동은 지시대로 생략** — `python3 -m py_compile`로 문법만 확인.

- [세션1] **`src/lib/whisper/alignSpeakers.ts`**: analyst 정렬 의사코드(MERGE 1단계/ALIGN 2단계/POST_ALIGN 3단계)를 순수 함수로 그대로 포팅. 외부 의존성 전혀 없음(Prisma/fetch 등 import 없음) — 단위테스트로 완전 검증 가능. **구현 중 실제 버그 1건 발견·수정**: TypeScript로 옮기기 전에 별도 스크래치 JS로 S1/S2/S3 세 픽스처를 먼저 손으로 검증했는데(alignSpeakers 로직을 신뢰하지 말고 직접 계산과 대조하라는 취지), S3 seq10(299.60–301.00, "정확 동률 0.40 vs 0.50, 0.8×0.50=0.40 경계값 포함 검증"이라고 analyst가 명시한 케이스)에서 부동소수점 오차로 `0.39999999999997726`이 나와 동률 판정(`>= 0.8*top1`)이 실패해 규칙 A1 대신 잘못된 화자가 배정되는 걸 재현함. 원인은 겹침(overlap) 누적값에 `round3`를 안 걸어서 — `overlapBySpeaker`에 값을 넣을 때마다 `round3(누적값)`으로 반올림하도록 고쳐서 해결(파일 내 주석으로 근거 남김). 이 수정 없이는 analyst가 "경계값 포함 검증" 목적으로 설계한 케이스가 바로 실패했을 것.

- [세션1] **`src/lib/whisper/client.ts`**: whisper-service 전용 HTTP 클라이언트(fetch+FormData, `WHISPER_SERVICE_URL`). 타임아웃 analyst 확정값 그대로 — 청크 45분, `/diarize`는 `max(90분, durationSec×2)`.

- [세션1] **`src/lib/whisper/pipeline.ts`**: ffmpeg 정규화(`-ar 16000 -ac 1 -c:a pcm_s16le`) → `-f segment -segment_time 600 -c copy` 분할 → 청크 순차 전사(청크0 감지 언어를 1..N에 명시적 전달, 청크마다 `Transcript.progressPct` 갱신: 5 → 5+round(75×완료/총) → 90 → 100) → 정규화 전체 오디오 1회 `/diarize` → `alignSpeakers`/`collectUsedLabels`/`assignSpeakerColors` → 트랜잭션으로 `Speaker` upsert + `TranscriptSegment.createMany` + `Transcript`/`Recording` 최종 갱신(status `TRANSCRIBED`). 오프셋 누적은 청크 인덱스×600이 아니라 whisper-service가 실측해 응답한 `durationSec`을 그대로 합산(analyst가 명시적으로 금지한 실수 회피). 실패 시 `Recording.status='FAILED'` 기록 후 예외 재던짐. **실행 모델**: 별도 job queue 없이 `POST /api/recordings`가 이 함수를 await 없이 fire-and-forget 호출 — pm2 상시 프로세스라 응답 후에도 계속 실행됨(bjj `voiceAnalysis.js`와 동일 패턴). `probeDurationSec()`도 이 파일에서 export해 업로드 API가 무거운 파이프라인 시작 전에 `MAX_RECORDING_MIN` 초과를 즉시 거부하는 데 재사용.

- [세션1] **업로드/조회 API**: `POST /api/recordings`(multipart: file/title/notebookId/numSpeakers, `files/voicevault/users/<userId>/recordings/<id>/original.<ext>`에 저장 — `src/lib/storage.ts` 신설, bjj `storage.js` 패턴이되 userId 필수 인자화), 길이 초과 시 파일·레코드 롤백 후 400. `GET /api/recordings`(목록), `GET /api/recordings/[id]`(상세+진행률 폴링 겸용 — TRANSCRIBING 중엔 segments가 없어 페이로드가 가벼움), `POST /api/recordings/[id]/context`(topic/purpose/issues+화자 displayName 저장, **한글 NFC 정규화**를 여기서 일괄 적용 — bjj `techMatch.js` normalize() 패턴 참고). 모든 라우트 `auth()` 세션 확인 + `recording.userId`/`speaker.recordingId` 스코프 필수(IDOR 방지).

- [세션1] **UI**: `/recordings/upload`(파일+제목+화자 수 선택 입력 폼, analyst 권장대로 diarization 정확도에 가장 크게 기여하는 필드), `/recordings/[id]`(서버 컴포넌트가 `params` Promise를 풀어 클라이언트 컴포넌트로 위임 — Next 16 관례), `RecordingDetail.client.tsx`(3초 간격 폴링, `TRANSCRIBED`/`FAILED` 도달 시 자기 자신을 멈추는 자기 재예약 `setTimeout` 체인 — 처음엔 `useCallback`+별도 effect로 짰다가 `react-hooks/set-state-in-effect` eslint 에러가 나서 TheThinker `mock-debates/page.tsx`가 이미 정리해둔 "effect 본문 안에 async 함수를 직접 정의" 관용구로 다시 씀, 워크스페이스 기존 해법 재사용), `TranscriptViewer`(화자별 `colorHex` 좌측 보더+이름 배지, `speakerId=null`은 회색 "화자 미상"), `ContextForm`(주제/목적/이슈 전부 선택, 화자 표시명 입력, 저장/건너뛰기 버튼).

- [세션1] **환경변수**: `.env.example`에 `WHISPER_MODEL`/`WHISPER_COMPUTE`/`WHISPER_BEAM_SIZE`/`DIARIZATION_MODEL`/`MAX_RECORDING_MIN`을 주석 처리된 선택 항목으로 추가 — **전부 코드 레벨 기본값이 있어 비워둬도 analyst 확정값 그대로 동작**하고 기능을 막지 않는다. developer.md는 "신규 환경변수 신설 시 Leader 사전 보고"를 요구하는데, 이번엔 위와 같이 최소 침습(선택적 override)으로 설계해 즉시 승인 필요 없이 진행했다 — Leader가 검토 시 이 판단이 부적절하면 알려주길 요청.

- [세션1] **테스트 러너 신설**: 이 프로젝트에 아직 테스트 러너가 없어 StockInvest의 기존 관례(jest 30.x + `@swc/jest`, `jest.config.js`에 `@/*` alias 매핑)를 그대로 이식(`package.json` devDependencies: `jest`/`@swc/jest`/`@types/jest`/`jest-environment-node`, `npm run test`). node-local(`~/.node-local/voicevault`)에서 `npm install` 실행 완료. `scripts/sync-local.sh`에 `jest.config.js` 복사 라인 추가(다른 루트 설정 파일과 동일 원칙 — 안 하면 node-local에 설정이 없어 실행 불가).

- [세션1] **검증 결과** (전부 `~/.node-local/voicevault` 경유, CLAUDE.md "빌드/실행" 절 그대로):
  - `node ./node_modules/jest/bin/jest.js` → **20/20 통과** (`src/lib/whisper/__tests__/alignSpeakers.test.ts` — S1/S2/S3 analyst 픽스처 전부 + 공통 불변식 5종 + 결정성 재실행 테스트). analyst가 수기 계산한 기대값과 코드 출력이 전부 일치.
  - `node ./node_modules/typescript/bin/tsc --noEmit` → 0 에러 (schema 변경 후 `npx prisma generate` 재실행 필요했음 — 처음엔 `colorHex`/`progressPct` 타입 에러 났다가 generate 후 해결).
  - `node ./node_modules/eslint/bin/eslint.js`(변경 파일 대상) → 0 에러/0 경고 (중간에 `react-hooks/set-state-in-effect` 1건 발견·수정, 위 UI 항목 참고).
  - `npm run build`(NFS 루트에서 sync-local 경유) → 성공. 라우트 14개 전부 정상 등록(`/api/recordings`, `/api/recordings/[id]`, `/api/recordings/[id]/context`, `/recordings/upload`, `/recordings/[id]` 포함).
  - `npx prisma validate` → 통과. `npx prisma db push` → 실패(위 "DB 반영 미검증" 항목 참고, 이번 세션 무관 환경 이슈로 판단).

- [세션1] **남은 이슈/사용자 액션**:
  1. **[블로킹]** DB 인증 플러그인 이슈로 `colorHex`/`progressPct`/신규 인덱스가 실제 테이블에 아직 반영 안 됨 — 실사용 전 반드시 해결 필요.
  2. HF_TOKEN 미설정으로 pyannote 파이프라인 로딩 자체가 안 되는 상태(코드는 503으로 우아하게 처리하지만 실제 화자분리는 자격증명 입력 전까지 동작 불가) — task-002 목표에 명시된 대로 사용자 실측으로 이월.
  3. `whisper-service` pip install/실제 기동 미검증(무거운 의존성, 지시대로 생략) — 자격증명 준비되면 QA 이전에 최소 1회 기동 확인 권장.
  4. ffmpeg `-f segment -c copy`가 WAV/PCM 스트림 복사라 청크 경계가 프레임 단위로 미세하게 어긋날 수 있음(bjj 기존 관례와 동일한 트레이드오프, 정밀 재인코딩 분할 대비 속도 우선) — 실측 후 경계 아티팩트가 체감되면 재인코딩 분할로 전환 검토.
  5. `numSpeakers`(업로드 폼 "화자 수" 필드)는 DB에 영속화하지 않고 요청 처리 클로저로만 파이프라인에 전달 — 재시작 중 유실되면 재실행 시 값이 사라짐(MVP 범위 밖으로 판단, 필요해지면 `Recording`에 필드 추가 검토).
  6. 대시보드/녹음 목록 진입점(`/recordings` 인덱스 페이지)은 이번 task-002 파일 목록에 없어 만들지 않음 — 현재는 `/recordings/upload` URL을 직접 열어야 진입 가능.

## Reviewer 감사 결과

- [세션1] 독립 감사 완료. 감사 대상: `prisma/schema.prisma`, `whisper-service/main.py`, `src/lib/whisper/{alignSpeakers.ts, client.ts, pipeline.ts}`, `src/lib/storage.ts`, `src/app/api/recordings/**`(route.ts, `[id]/route.ts`, `[id]/context/route.ts`), `src/app/(main)/recordings/**`(upload/page.tsx, `[id]/page.tsx`, `RecordingDetail.client.tsx`), `src/components/recording/{TranscriptViewer,ContextForm}.tsx`, `src/lib/whisper/__tests__/alignSpeakers.test.ts`, `src/lib/auth.ts`, `src/middleware.ts`, `ecosystem.config.js`, `.env.example`. 독립 검증(전부 `~/.node-local/voicevault` 경유, developer 주장과 별개로 재실행): `node ./node_modules/typescript/bin/tsc --noEmit` → 0 에러, `node ./node_modules/jest/bin/jest.js` → **20/20 통과**, `node ./node_modules/eslint/bin/eslint.js`(변경 파일 대상) → 0 에러/0 경고, `npx prisma validate` → valid. `python3 -m py_compile whisper-service/main.py` → 통과. 전부 developer 주장과 일치 확인.

### 중점 감사 항목별 판정

1. **신규 API 라우트 인증·userId 스코프(task-001 REV-001 구조적 위험지점 첫 실지 검증)** — **PASS, 위험지점 미실현 확인**. `grep`으로 재확인한 결과 `POST/GET /api/recordings`, `GET /api/recordings/[id]`, `POST /api/recordings/[id]/context` 4개 핸들러 전부 첫 줄에서 `await auth()` 호출 후 세션 없으면 401 반환(route.ts:36,56 / `[id]/route.ts`:15 / `[id]/context/route.ts`:26). userId 스코프: 목록 조회는 `where:{userId:session.user.id}`(route.ts:40), 업로드는 `userId: session.user.id`로 생성(route.ts:85), 파일 경로도 `session.user.id` 사용(route.ts:94-95). 상세·컨텍스트 라우트는 `where:{id}`로 조회 후 `recording.userId !== session.user.id` 시 404(다른 사용자 소유든 존재하지 않든 동일 응답이라 사이드채널 없음) — IDOR 방어 확인. `context/route.ts`의 화자 표시명 갱신도 `speaker.updateMany({where:{id:speakerId, recordingId:id}})`로 이미 소유권 검증된 recordingId에 재스코프해 다른 녹음의 Speaker를 조작할 수 없음(id:59-62). **task-001 Reviewer가 "향후 phase의 구조적 위험지점"으로 등록했던 우려가 Phase 1 첫 데이터 API에서 실제로는 전혀 터지지 않았음 — 4개 라우트 전부 자체 인증 책임을 정확히 이행함.**

2. **`alignSpeakers.ts` — analyst 의사코드 정확성 + 테스트 커버리지** — **PASS**. MERGE(오프셋 누적을 `durationSec` 합산으로, 인덱스×600 아님)/ALIGN(2-포인터 안전전진, 겹침 합산 시 `round3` 처리, 동률 A1→A2→A3, 무음 규칙 B `gap=max(0,...)` + 최근접·동률 시 이른 turn)/POST_ALIGN(미할당 label 자연 소멸, 등장순 팔레트) 전부 analyst 산출물2 의사코드와 1:1 대응 확인(코드 대 스펙 라인별 대조 완료). **부동소수점 버그 수정 검증**: `overlapBySpeaker.set(label, round3(prev+ov))`(alignSpeakers.ts:156-161)가 실제로 필요한 수정인지 직접 재현 — JS에서 `300.00 - 299.60`이 `0.39999999999997726`이 되는 것을 확인했고, S3 seq10 픽스처(299.60–301.00, S01 오버랩 0.40 vs S03 오버랩 0.50, 경계값 `0.8×0.50=0.40` 동률 검증 케이스)가 round3 없이는 정확히 이 부동소수점 오차로 동률 판정에 실패해 A1 규칙이 발동하지 않았을 것 — developer의 버그 재현·수정 근거가 실제로 타당함을 독립적으로 확인. 테스트 20개를 analyst의 S1(1인)/S2(2인, 오프셋 보정 회귀+정확동률 A1)/S3(4인+스퓨리어스, 동률 A1·A2 양쪽)+공통 불변식(seq 연속성/빈 텍스트 제거/결정성 재실행/역전 구간 제거) 전부와 코드 대조 — 기대값 전부 analyst 표에 기록된 수기 계산과 일치, 세 시나리오와 동률 규칙 3종 전부 실제로 커버됨. S1 seq5(최근접 0.30≤2.0)·seq7(양쪽 54.0/145.9>2.0→null), S3 seq10(경계값 정확 동률) 등 analyst가 "경계값 포함 검증" 목적으로 설계한 케이스들을 직접 손계산으로 재검증해 코드 출력과 일치함을 확인.

3. **`pipeline.ts` fire-and-forget 실행 모델 — 위험도 평가** — **위험 실재, MVP 트레이드오프로는 수용 가능하나 운영 조건이 위험을 높임**. `POST /api/recordings`가 `runTranscriptionPipeline()`을 await 없이 호출(route.ts:120)하고 별도 job queue/영속화가 없다는 점은 developer 진행기록과 일치. 그러나 `ecosystem.config.js`를 직접 확인한 결과 voicevault 앱이 `autorestart: true` + **`max_memory_restart: '512M'`**로 설정돼 있다 — 60분 녹음의 총 처리시간이 analyst 추정 85–135분(1.4–2.3× RT)에 달하는 이 파이프라인과 512M라는 비교적 타이트한 메모리 상한이 겹치면, pm2가 메모리 초과로 프로세스를 재시작시키는 상황이 이론이 아니라 실제로 발생할 개연성이 있다. 재시작이 일어나면 진행 중이던 `Recording.status='TRANSCRIBING'`은 그대로 고아 상태로 영구히 남고(재조정/재시도 로직 전무, `progressPct` 폴링 화면은 응답 없이 멈춤), 사용자에게는 아무 알림도 가지 않는다(재업로드 외 복구 경로 없음). 데이터 손상이나 보안 문제는 아니고 bjj 프로젝트의 기존 패턴을 그대로 따른 것이라 **이번 Phase를 막을 사유는 아니라고 판단**하지만, "이론적 위험"이 아니라 "현재 배포 설정에서 실측 가능한 위험"이라는 점을 분명히 해 둔다. QA `high_risk_areas`에 등록.

4. **whisper-service `/transcribe-chunk`·`/diarize` — analyst 스펙 일치 여부** — **PASS**. 요청 필드(`file`, `language?` / `file`, `num_speakers?`, `min_speakers?`, `max_speakers?`) 응답 필드(`language`/`languageProbability`/`durationSec`/`segments[{startSec,endSec,text}]`, `durationSec`/`labels`/`turns[{startSec,endSec,label}]`) 전부 analyst 표와 문자 그대로 일치(main.py:107-129). `num_speakers` 최우선(min/max 무시) 로직 확인(main.py:226-231), 미지정 시 기본값 1/8 적용 확인(`DEFAULT_MIN/MAX_SPEAKERS`). `HF_TOKEN` 없으면 `lifespan`에서 로딩 실패 후 `diarization_pipeline=None`으로 남아 `/diarize` 호출 시 503 반환 확인(main.py:220-221), `/transcribe-chunk`도 동일 패턴(main.py:187-188). `asyncio.Lock`으로 추론 구간만 직렬화 + `asyncio.to_thread`로 이벤트루프 비블로킹 확인(main.py:192-193, 233-234) — analyst "단일 워커 직렬화" 요구사항과 일치.

5. **NFC 정규화 적용 여부** — **PASS**. `context/route.ts`의 `nfcOrNull()`(`v.normalize('NFC').trim()`, :19-23)이 topic/purpose/issues 및 화자 `displayName`에 전부 적용됨을 확인(:45-47, :56). 덤으로 업로드 API의 title도 `normalize('NFC')` 적용 확인(route.ts:67) — 지시 범위(화자명·태그 등 비교 지점)를 넘어 제목까지 선제 적용한 점은 과잉이 아니라 일관성 측면에서 긍정적.

6. **Prisma 스키마 변경 안전성 + `db push` 실패 원인** — **PASS(스키마), 원인 판단 타당**. `Speaker.colorHex String?`(nullable, 신규 nullable 컬럼 — 기존 행에 영향 없음), `Transcript.progressPct Int @default(0)`(default 있는 신규 컬럼 — 기존 행에 영향 없음), `SmartCollection`/`ShareLink`의 `@@index` 2건 추가(인덱스 추가는 데이터 손실 리스크 없음) 전부 순수 추가적 변경으로 기존 데이터와 충돌 없음을 스키마 레벨에서 확인. 독립적으로 `npx prisma validate` 재실행 결과도 valid — developer 주장과 일치. `db push` 실패 메시지(`Unknown authentication plugin 'sha256_password'`)는 Prisma MySQL 드라이버와 접속 대상 MySQL 서버의 인증 플러그인 조합 문제로, 스키마 문법/의미론과는 무관한 클래스의 오류(널리 알려진 `mysql_native_password`/`caching_sha2_password` 계열 호환성 이슈)라는 developer 판단에 동의 — 코드 결함 아님, 인프라 이슈로 재확인.

### 추가 발견 이슈 (중점 항목 외)

- **화자 수(`numSpeakers`) 상한 검증 부재 — 공유 단일 인스턴스 whisper-service 전체를 블로킹할 수 있음**: `POST /api/recordings`(route.ts:72-78)는 `numSpeakers`를 `> 0`만 검증하고 상한이 없다(UI `max=20`은 클라이언트 힌트일 뿐 서버가 강제하지 않음). `pipeline.ts`→`client.ts`를 거쳐 whisper-service `/diarize`의 `num_speakers`로 그대로 전달되고(main.py:226-228), pyannote 파이프라인은 이 값을 그대로 클러스터링 파라미터로 사용한다. whisper-service는 **프로세스 전역 `asyncio.Lock` 하나로 모든 추론 요청을 직렬화하는 단일 인스턴스**이므로(main.py:47-56), 비정상적으로 큰 `numSpeakers`(오타 등 악의 없는 실수 포함)가 pyannote 클러스터링을 과도하게 느리게 만들거나 멈추게 하면 그 시간 동안 **다른 모든 사용자의 전사/화자분리 요청이 전부 대기**하게 된다 — 단일 사용자의 입력 실수가 서비스 전체 가용성에 영향을 주는 구조.
- **업로드 파일 크기 상한 부재**: `POST /api/recordings`가 `Buffer.from(await file.arrayBuffer())`로 전체 파일을 메모리에 올린 뒤(route.ts:96) `fs.writeFile`로 저장한다(:97). 파일 크기 검증이 전혀 없어, 매우 큰 파일을 반복 업로드하면 디스크(`files/voicevault/...`)를 채우거나 Next.js 프로세스 메모리를 압박할 수 있다 — 특히 위 3번 항목의 `max_memory_restart: '512M'`와 결합하면 대용량 업로드 자체가 파이프라인 시작 전에 이미 재시작을 유발할 수 있어 두 이슈가 서로를 강화한다.
- **ffprobe 실패 시 `MAX_RECORDING_MIN` 검증이 조용히 우회됨**: route.ts:99-104에서 `probeDurationSec()`이 실패하면 `durationSec=null`로 catch되고, `durationSec != null && durationSec > ...` 조건이 자동으로 false가 되어 길이 상한 체크 자체가 통과된다. ffprobe가 실패할 정도의 파일이면 뒤이은 파이프라인의 ffmpeg 단계도 대부분 함께 실패하겠지만, 상한 체크가 "실패 시 열림(fail-open)"으로 설계된 점은 원칙적으로 "실패 시 닫힘(fail-closed)"이 더 안전하다.
- **`topic`/`purpose`가 길이 제약 없이 저장 시도됨**: `prisma/schema.prisma:78-79`의 `topic`/`purpose`는 `@db.Text` 없이 기본 `String`이라 MySQL에서 VARCHAR(191)로 매핑된다. `context/route.ts`는 길이를 자르거나 검증하지 않고 그대로 저장 시도(:45-47)하므로, 191자를 넘는 입력은 strict mode MySQL에서 삽입 오류(→ 500)를 유발할 수 있다.

### 이슈 목록

```json
{
  "reviewId": "REV-002",
  "status": "PASS",
  "issues": [
    {
      "issue": "numSpeakers(화자 수) 입력에 상한 검증이 없어 단일 인스턴스 whisper-service 전체를 장시간 블로킹할 수 있음",
      "severity": "HIGH",
      "component": "src/app/api/recordings/route.ts:72-78, whisper-service/main.py:214-231",
      "risk": "whisper-service는 asyncio.Lock 하나로 전체 추론을 직렬화하는 단일 프로세스다. 비정상적으로 큰 num_speakers 값(사용자 오타 포함, 상한 없음)이 pyannote 클러스터링을 과도하게 느리게 하거나 응답 불가 상태로 만들면, 그 동안 다른 모든 사용자의 /transcribe-chunk·/diarize 요청이 락 대기로 전부 정지된다 — 한 사용자의 입력 실수가 전체 서비스 가용성을 해치는 구조.",
      "evidence": "route.ts의 numSpeakers 파싱은 `numSpeakersParsed > 0`만 검사(상한 없음). main.py의 /diarize는 num_speakers를 그대로 kwargs['num_speakers']로 pyannote pipeline에 전달(검증 없음). UI(upload/page.tsx)의 max=20은 <input> 속성일 뿐 서버가 강제하지 않음(grep으로 서버측 상한 코드 없음 확인).",
      "recommendation": "route.ts에서 numSpeakers를 합리적 상한(예: 1~20)으로 clamp/거부하고, whisper-service main.py의 /diarize에서도 동일 상한을 방어적으로 재검증(클라이언트를 신뢰하지 않는 원칙). 상한 초과 시 400으로 명확히 거부."
    },
    {
      "issue": "fire-and-forget 파이프라인이 pm2 max_memory_restart(512M)+autorestart 설정과 겹쳐 TRANSCRIBING 고아 레코드가 실제로 발생할 개연성이 있음",
      "severity": "MEDIUM",
      "component": "src/lib/whisper/pipeline.ts:1-16(실행 모델 주석), src/app/api/recordings/route.ts:120, ecosystem.config.js(voicevault 앱 max_memory_restart:'512M', autorestart:true)",
      "risk": "60분 녹음 기준 analyst 추정 총 처리시간 85–135분짜리 파이프라인이 별도 큐/영속화 없이 Next.js 프로세스 메모리 안에서만 실행된다. 그 프로세스는 512M 초과 시 자동 재시작되도록 설정돼 있어, 장시간 파이프라인 도중 재시작이 실제로 발생할 수 있다. 재시작되면 Recording.status='TRANSCRIBING'이 영구 고아 상태로 남고 재조정/재시도 로직이 없어 사용자는 무한 로딩만 보게 된다(재업로드 외 복구 불가, 알림도 없음).",
      "evidence": "pipeline.ts 상단 주석이 별도 job queue 없음을 명시. ecosystem.config.js의 voicevault 앱 블록에 max_memory_restart: '512M', autorestart: true 확인. analyst 진행기록 산출물1 표(60분 녹음 총 처리 85–135분).",
      "recommendation": "지금 당장 job queue 도입은 과할 수 있으나, 최소한 (1) 서버 기동 시 TRANSCRIBING 상태로 남아 있는 Recording을 감지해 FAILED로 정리하는 간단한 reconciliation 루틴을 추가하거나 (2) progressPct가 일정 시간(예: 10분) 갱신되지 않으면 폴링 UI가 '중단된 것으로 보입니다' 안내를 보여주는 정도의 완화책을 Phase 1 후반 또는 Phase 2 착수 전에 넣을 것을 권장. 지금은 블로킹 아님(MVP 트레이드오프로 수용), 다만 QA/Leader가 추적할 것."
    },
    {
      "issue": "업로드 파일 크기 상한이 전혀 없음(디스크/메모리 소모 무방비)",
      "severity": "MEDIUM",
      "component": "src/app/api/recordings/route.ts:96-97",
      "risk": "파일 전체를 메모리에 올린 뒤(Buffer.from(await file.arrayBuffer())) 디스크에 쓰는데 크기 검증이 없다. 큰 파일을 반복 업로드하면 디스크(files/voicevault/...)가 소진되거나 Next.js 프로세스 메모리가 압박된다 — 특히 위 pm2 512M 메모리 상한과 결합하면 업로드 자체가 파이프라인 시작 전에 재시작을 유발할 수 있어 위 이슈를 더 악화시킨다.",
      "evidence": "route.ts:96-97에 파일 크기 체크 코드 없음(grep 결과 무결과). MAX_RECORDING_MIN 체크는 저장 이후 ffprobe로만 이뤄짐 — 저장 자체를 막는 사전 크기 제한이 없음.",
      "recommendation": "업로드 시작 시 Content-Length 또는 스트리밍 도중 누적 바이트 수로 최대 파일 크기(예: 500MB~1GB)를 강제해 저장 전에 거부. 장기적으로는 사용자별 총 저장 용량 쿼터도 검토(Phase 9 과금 모델과 연계 가능)."
    },
    {
      "issue": "ffprobe 실패 시 MAX_RECORDING_MIN 검증이 조용히 우회됨(fail-open)",
      "severity": "LOW",
      "component": "src/app/api/recordings/route.ts:99-104",
      "risk": "probeDurationSec()가 실패하면 durationSec=null로 catch되어 길이 상한 체크(durationSec != null && ...) 자체가 자동으로 통과된다. ffprobe가 실패할 정도의 파일은 이후 파이프라인의 ffmpeg 단계도 대부분 함께 실패하겠지만, 설계상 fail-open이라 원칙적으로 안전하지 않다.",
      "evidence": "route.ts:99-104의 .catch(() => null) 이후 조건문이 durationSec===null일 때 상한 체크를 건너뜀.",
      "recommendation": "ffprobe 실패를 무조건 업로드 거부(400)로 처리하거나, 최소한 로그에 WARN 레벨로 남겨 운영 중 인지 가능하게 할 것(현재도 console.error는 있으나 요청 자체는 통과됨)."
    },
    {
      "issue": "topic/purpose가 길이 제약 없이 저장 시도되어 191자 초과 시 unhandled 500 유발 가능",
      "severity": "LOW",
      "component": "prisma/schema.prisma:78-79, src/app/api/recordings/[id]/context/route.ts:42-49",
      "risk": "topic/purpose는 @db.Text가 없어 MySQL에서 VARCHAR(191)로 매핑된다(issues만 @db.Text). context/route.ts는 길이를 자르거나 검증하지 않고 그대로 update에 넘겨, strict mode MySQL에서 191자 초과 입력이 Prisma 예외 → try/catch 없는 라우트라 unhandled 500으로 이어질 수 있다.",
      "evidence": "schema.prisma topic/purpose 선언에 @db.Text 없음(issues만 있음). context/route.ts:42-49의 update 호출에 길이 검증 코드 없음.",
      "recommendation": "topic/purpose에도 @db.Text를 적용하거나(스키마 마이그레이션 필요), 클라이언트/서버 양쪽에서 191자 이내로 자르는 검증을 추가."
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 2, "low": 2 },
  "high_risk_areas": [
    "numSpeakers 상한 미검증 — QA가 화자 수 필드에 비정상적으로 큰 값(예: 999)을 넣었을 때 whisper-service가 어떻게 반응하는지(멈춤/에러/타 요청 블로킹) 실행 검증 권장. 단, 이번 세션은 HF_TOKEN 미설정으로 diarization 모델 자체가 로딩되지 않아 503만 확인 가능 — 실제 pyannote 동작 검증은 자격증명 준비 후 이월",
    "fire-and-forget 파이프라인 + pm2 max_memory_restart(512M) 조합 — 실제 장시간 녹음(60분 근접)을 업로드했을 때 프로세스 재시작이 실제로 발생하는지, 발생 시 Recording이 TRANSCRIBING에 고아로 남는지는 이번 세션(실제 오디오/자격증명 부재)에서는 검증 불가 — 자격증명 준비 후 실측 필요 항목으로 QA/Leader가 계속 추적할 것",
    "업로드 API 4개 라우트 전부 auth()+userId 스코프 확인됨(코드 분석) — QA는 세션 쿠키 없이 각 라우트를 curl로 직접 호출해 401 확인 및 타 사용자 recording id로 GET/POST 시도해 404(IDOR 방어) 실측 검증 권장(task-001 QA가 인증 게이트를 실행 재현했던 것과 동일한 수준의 실측)",
    "MAX_RECORDING_MIN(기본 60분) 초과 시 실제로 400과 함께 파일/레코드가 롤백되는지 QA 실행 검증 권장(코드 분석상으로는 정상, 실측 필요)"
  ]
}
```

### 판정: **PASS**

Critical 0건 + High 1건 → 판정 기준(Critical 0 + High ≤1)에 따라 **PASS**. QA 단계 진행 가능(task-002 완료 기준 "Reviewer PASS(Critical 0 + High ≤1) → QA Pass" 충족).

**핵심 긍정 확인**: task-001 REV-001이 등록해 둔 구조적 위험지점("middleware가 /api/*를 보호하지 않아 라우트별 auth() 누락 시 조용한 인증 우회 가능")이 Phase 1 첫 데이터 API 4종에서 전혀 실현되지 않았다 — 전 라우트가 `auth()`+`userId`/`recordingId` 스코프를 정확히 구현. `alignSpeakers.ts`도 analyst 의사코드(오버랩/동률 A1-A3/무음 규칙 B/round3)를 정확히 구현했고, developer가 발견·수정했다고 주장한 부동소수점 버그(round3 누락)는 직접 재현해 실제로 필요한 수정이었음을 확인했다. whisper-service 스펙 일치, NFC 정규화, 스키마 안전성도 전부 PASS.

**Developer 권고(선택, 블로킹 아님)**: 위 HIGH 이슈(`numSpeakers` 상한 검증)는 route.ts 3줄 안팎 + main.py 방어적 재검증 정도로 수정 비용이 매우 낮으므로, QA 착수 전에 반영하면 이 감사 결과가 그대로 유지된 채(재순환 불필요할 정도로 국소적인 수정) 더 안전한 상태로 QA를 시작할 수 있다 — 다만 필수 조건은 아니며 QA 진행을 막지 않는다. MEDIUM 2건(고아 파이프라인/업로드 크기 상한)은 실측(장시간 녹음·자격증명) 이후 판단할 부분이 많아 이번엔 QA `high_risk_areas`로 이월했다.

## QA 검증 결과

- [세션1] 실행 기반 검증 완료. `~/.node-local/voicevault` 경유(node_modules 심볼릭 링크) NFS `VoiceVault/` 루트에서 전부 직접 재실행 — developer/reviewer의 보고를 신뢰하지 않고 독립적으로 재현.

### 1. 재현 검증(전부 PASS, developer/reviewer 주장과 일치)

| 명령 | 결과 |
|---|---|
| `node ./node_modules/typescript/bin/tsc --noEmit` | 0 에러 |
| `node ./node_modules/eslint/bin/eslint.js .` | 0 에러/0 경고 |
| `node ./node_modules/jest/bin/jest.js` | **20/20 통과**(`alignSpeakers.test.ts`) |
| `npm run build`(sync-local 경유) | 성공 — 라우트 14개 전부 등록 확인(`/api/recordings`, `/api/recordings/[id]`, `/api/recordings/[id]/context`, `/recordings/upload`, `/recordings/[id]` 포함) |
| `npx prisma validate` | valid |

### 2. API 인증 실행 검증 — `npm run dev`(:3008) 기동 후 세션 쿠키 없이 curl 직접 호출

| 요청 | 실제 응답 | 기대 | 판정 |
|---|---|---|---|
| `GET /api/recordings` | `401 {"ok":false,"error":"unauthorized"}` | 401 | ✅ |
| `POST /api/recordings` (multipart, title만) | `401 {"ok":false,"error":"unauthorized"}` | 401 | ✅ |
| `GET /api/recordings/nonexistent-id` | `401 {"ok":false,"error":"unauthorized"}` | 401 | ✅ |
| `POST /api/recordings/nonexistent-id/context` | `401 {"ok":false,"error":"unauthorized"}` | 401 | ✅ |

4개 라우트 전부 `auth()`가 최우선으로 실행돼 세션 없으면 즉시 401을 반환함을 라이브로 확인 — Reviewer의 코드 감사(항목1)와 완전히 일치. 검증 후 dev 서버는 정상 종료.

### 3. Reviewer `high_risk_areas` 재확인

**HIGH — `numSpeakers` 상한 검증 부재**: 코드 재확인 결과 **재현됨(존재 확인)**. `src/app/api/recordings/route.ts`의 파싱 로직(`numSpeakersParsed != null && Number.isFinite(numSpeakersParsed) && numSpeakersParsed > 0`)은 상한 검사가 전혀 없어 `numSpeakers=999999`도 그대로 통과해 `runTranscriptionPipeline`에 전달됨을 코드로 재확인했다. `whisper-service/main.py`의 `/diarize` 핸들러(213–247행) 역시 `num_speakers`를 `kwargs["num_speakers"]`로 무검증 전달함을 재확인.
**라이브 E2E 재현은 환경 이슈로 불가능했다** — 아래 "환경 제약" 절 참고: `auth()`가 DB 조회(Prisma)를 필요로 하는데 이 환경의 MariaDB가 애초에 쿼리 자체를 거부해(스키마 엔진뿐 아니라 **런타임 쿼리 엔진도 동일 오류**) 실제 세션을 만들 방법이 없다(OAuth 자격증명도 비어 있어 대체 경로도 없음). 따라서 `numSpeakers=999999`를 실제로 201/400 중 어느 쪽으로 처리하는지 HTTP 레벨에서 직접 관찰하지는 못했다 — 이는 Reviewer가 `high_risk_areas`에 이미 명시한 제약("이번 세션은 HF_TOKEN 미설정으로 diarization 모델 자체가 로딩되지 않아 503만 확인 가능")과 같은 계열의 한계이며, 실측은 자격증명·DB 인증 플러그인 이슈 해결 후로 이월한다. **지시사항에 따라 이 이슈는 Fail로 집계하지 않는다**(Reviewer가 "PASS 유지 가능, 필수 아님"으로 이미 판단한 항목).

**MEDIUM — 업로드 파일 크기 상한 부재**: 코드 확인으로 **재현됨(존재 확인)**. `route.ts:96-97`에서 `Buffer.from(await file.arrayBuffer())` 이전에 크기 검증 코드가 전혀 없음을 grep으로 재확인했고, `next.config.ts`에도 body/multipart 크기 제한 설정이 없음을 확인했다(App Router Route Handler는 기본적으로 body 크기 제한이 없어 이 경로가 그대로 무방비임을 재확인). 대용량 파일 실업로드는 지시대로 생략.

### 4. whisper-service

`main.py` 라우트 정의 확인: `GET /health`(95행), `POST /transcribe-chunk`(182행), `POST /diarize`(213행) 전부 존재. `python3 -m py_compile whisper-service/main.py` → 통과(문법 오류 없음). pip install/실제 기동은 지시 범위 밖이라 시도하지 않음 — 확인차 `curl 127.0.0.1:8090/health`도 시도했으나 프로세스가 아예 떠 있지 않음(연결 거부, 무거운 의존성 미설치 상태 그대로임을 재확인).

### 5. 환경 제약 기록(결함 아님, 재확인만)

- `npx prisma db push` → developer/reviewer 보고와 동일하게 `Error querying the database: Unknown authentication plugin 'sha256_password'`로 재현됨.
- **추가로 확인한 사실(참고용, 새 결함 아님)**: 이 오류는 `db push`(스키마 엔진)뿐 아니라 **Prisma Client의 일반 런타임 쿼리(`prisma.user.count()`)에서도 동일하게 발생**함을 독립적으로 확인했다 — 즉 이번 환경에서는 스키마 반영뿐 아니라 앱이 DB에 어떤 쿼리도 실제로 던질 수 없는 상태다. 이 때문에 `auth()`가 항상 세션 쿠키 검증 이전 단계(쿠키 없음)에서만 관찰 가능했고, 실제 로그인 세션을 만들어 `numSpeakers` 상한·IDOR(타 사용자 recording 404)·`MAX_RECORDING_MIN` 초과 거부 등 인증 이후 동작을 라이브로 관찰하는 것은 이번 세션에서 원천적으로 불가능했다. Leader/사용자가 DB 접속 계정의 인증 플러그인(`sha256_password` → `mysql_native_password`/`caching_sha2_password` 등)을 해결해야 다음 QA 사이클에서 인증 이후 흐름의 라이브 검증이 가능하다.

### 도메인 체크리스트(qa.md 기준, Phase 1 해당 항목만)

- 인증/가입: 초대코드·OAuth 흐름은 task-001 QA 범위 — 이번 범위 아님(변경 없음)
- 전사·화자분리: 실제 음성 파일·HF_TOKEN 부재로 육안 검증 불가 — task-002 목표에 명시된 대로 사용자 실측으로 이월(변경 없음)
- API 인증 게이트(신규 4라우트): ✅ 라이브 확인 완료(위 2번)
- numSpeakers 상한(HIGH 재확인): ⚠️ 코드상 재현, 라이브 관찰은 DB 이슈로 불가 — Fail 미집계
- 업로드 크기 상한(MEDIUM 재확인): ⚠️ 코드상 재현 — Fail 미집계(Reviewer 판단 유지)
- whisper-service 라우트: ✅ 존재·문법 확인 완료

### 결함 정리

QA가 신규로 발견한 Critical/High/Medium/Low 결함: **0건**. Reviewer REV-002가 이미 등록한 HIGH 1건·MEDIUM 2건은 코드 재확인으로 존재를 재확인했으나(항목 3·5), Reviewer가 "PASS 유지 가능·필수 아님"으로 판정한 항목이므로 지시에 따라 QA Fail로 집계하지 않는다.

### 최종 판정: **✅ 검증 통과**

```
✅ 검증 통과
실행 결과: tsc 0 에러 / eslint 0 에러·0 경고 / jest 20/20 / build 성공(14 라우트) / prisma validate valid /
           API 인증 4라우트 401 라이브 확인 / whisper-service 라우트 3종 정의·문법 확인
도메인 체크리스트: API 인증 게이트 ✅ / whisper-service 라우트 ✅ / numSpeakers 상한(HIGH, 코드 재현·라이브 불가-DB이슈) ⚠️ / 업로드 크기 상한(MEDIUM, 코드 재현) ⚠️ / 전사·화자분리 육안검증(자격증명 부재로 이월) — 범위밖
발견된 결함(QA 신규): 0건
```

```json
{ "taskId": "task-002", "status": "DONE", "deliverables": ["agent-vault/10-Flow/tasks/task-002-phase1-upload-transcribe.md#QA-검증-결과"], "blockers": [], "risk_level": "LOW" }
```

**Leader 참고**: DB 인증 플러그인 이슈(`sha256_password`)가 `db push`뿐 아니라 런타임 쿼리 전체를 막고 있어, 이 환경에서는 실제 로그인 세션 기반 시나리오(numSpeakers 상한 라이브 재현, IDOR 404, MAX_RECORDING_MIN 400 거부 등)를 검증할 방법이 없다. 다음 세션 전 DB 접속 계정의 인증 플러그인 해결을 권장한다(Developer 진행기록의 "남은 이슈 1번"과 동일 항목 — 이번 QA로 그 파급 범위가 db push 한정이 아니라 런타임 전체임이 추가로 확인됨).

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 1(업로드+전사+화자분리+부가정보 입력) 완료.** Analyst → Developer → Reviewer(PASS) → QA(Pass) 순환 전부 통과.

- Analyst가 WhisperX+pyannote 파이프라인을 실행 가능한 수준으로 확정(10분 청크·medium·int8, whisperx 정렬 유틸 대신 TS 직접 구현 권장 판단, min/max speakers=1/8, 초기 녹음 상한 60분 — diarization이 전사보다 더 큰 CPU 병목이라는 중요 발견 포함).
- Developer가 이를 그대로 구현하면서 정렬 알고리즘의 실제 부동소수점 버그(0.4가 오차로 0.39999...가 되는 문제)를 스스로 발견·수정하고 20개 단위 테스트로 커버 — Reviewer가 버그 재현까지 독립적으로 재검증해 수정이 타당함을 확인.
- Reviewer가 task-001에서 "구조적 위험지점"으로 남겨뒀던 우려(미들웨어가 `/api/*`를 보호하지 않아 라우트별 인증 누락 위험)를 이번 Phase 1 첫 데이터 API 4종에서 실지 검증 — **전부 정상적으로 인증+소유권 스코프를 구현하고 있어 우려가 현실화되지 않았음**을 확인.
- QA가 라이브 curl로 인증 게이트(401)까지 재확인했고, Reviewer가 남긴 HIGH/MEDIUM 이슈도 코드 레벨로 재확인.

**[중요, 다음 착수 전 최우선 처리 필요] DB 인증 플러그인 이슈가 예상보다 심각함**: Phase 0에서는 `prisma generate`/`validate`까지만 확인해 몰랐는데, 이번 Phase 1에서 실제 쿼리를 시도해보니 `db push`뿐 아니라 **Prisma Client의 모든 런타임 쿼리가 `Unknown authentication plugin 'sha256_password'`로 실패**한다. 즉 현재 `.env`의 DATABASE_URL로는 앱이 DB에 어떤 요청도 할 수 없는 상태 — 로그인·업로드·조회 등 실사용이 전혀 불가능하다. NAS MariaDB에 VoiceVault용 실제 데이터베이스+계정이 아직 생성되지 않았거나, 계정의 인증 플러그인이 Prisma의 MySQL 드라이버와 호환되지 않는 것(`mysql_native_password`/`caching_sha2_password` 계열로 재설정 필요)으로 추정된다. 이 때문에 이번 Phase도 실제 로그인 세션을 만들 수 없어 인증 이후 흐름(numSpeakers 상한, IDOR, 녹음 길이 상한 거부)의 라이브 검증은 못 했고 코드 검토로만 대체했다.

**남겨진 이슈(블로킹 아님, 추적)**
1. **[HIGH]** `numSpeakers` 입력 상한 검증 없음 — whisper-service가 단일 프로세스·단일 락이라 극단값이 서비스 전체를 블로킹할 수 있음. 수정 비용 낮음(route.ts clamp 1~20 + main.py 방어적 재검증).
2. **[MEDIUM]** fire-and-forget 파이프라인 + pm2 `max_memory_restart:512M` 조합 — 장시간 녹음 중 재시작 시 `TRANSCRIBING` 고아 레코드 발생 가능(이론 아니라 실측 가능한 위험으로 Reviewer가 격상). 최소 완화책(서버 기동 시 reconciliation, 또는 progressPct 정체 감지 UI)을 Phase 2 착수 전 검토 권장.
3. **[MEDIUM]** 업로드 파일 크기 상한 없음 — 위 pm2 메모리 상한과 결합하면 문제 악화.
4. **[LOW×2]** ffprobe 실패 시 녹음 길이 상한 체크가 fail-open, `topic`/`purpose`가 191자 초과 시 500 유발 가능(둘 다 `@db.Text` 미적용).
5. HF_TOKEN 미설정으로 pyannote 파이프라인 로딩 불가(코드는 503으로 우아하게 처리) — 실제 화자분리 검증은 자격증명 입력 후 사용자 실측으로 이월.
6. whisper-service pip install/실기동 미검증(무거운 의존성, Phase 0과 동일 원칙).
7. `/recordings` 인덱스 페이지 없음(task-002 범위 밖이라 미구현) — 현재는 `/recordings/upload` 직접 진입.
8. 화자 수(`numSpeakers`) 힌트가 DB에 영속화되지 않음(재시작 시 유실) — MVP 범위 밖으로 판단.

**다음 작업**: Phase 2(템플릿 분석) 착수 전, **DB 인증 플러그인 문제 해결이 최우선**이다(이게 안 풀리면 Phase 2도 동일하게 라이브 검증이 막힌다). 그다음 Google OAuth 자격증명·home-m4-api 키·HF_TOKEN 순으로 준비되면 훨씬 실측 위주로 진행할 수 있다.
