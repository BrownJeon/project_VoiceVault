---
tags:
  - type/task
  - domain/transcription
  - domain/ops
aliases:
  - 화자분리 활성화
status: done
updated: 2026-08-27
---
# task-016 화자분리(pyannote) 활성화

## 배경

[[task-014-live-browser-e2e]] 준비 중 "전사 기능 미구현" 보고를 조사해 **미구현이 아니라 미설치**임을 확인하고(2026-08-27 오전) 의존성 설치·서비스 기동까지 마쳤으나, `HF_TOKEN` 부재로 화자분리만 비활성 상태였다. 사용자가 HuggingFace 토큰을 발급해 `.env`에 기입하면서 이 라운드를 시작했다.

## 사용자 질의와 답변 요약

사용자가 HuggingFace 도입 전 두 가지를 확인했다.

1. **"비용이 청구되나?"** → 아니오. 모델 가중치 다운로드는 무료·무제한이고, 유료는 Inference API/Endpoints/Pro/Spaces GPU인데 전부 미사용. 실제로 전사 모델(`Systran/faster-whisper-medium` 1.5GB)이 이미 토큰 없이 무료로 받아져 동작 중이었다.
2. **"BJJ처럼 파일 다운로드로 하면 되지 않나?"** → 전제 정정 필요. 받아오는 것은 음성파일이 아니라 **모델 가중치**이고, BJJ도 `~/.cache/whisper/small.pt`(483MB)를 OpenAI CDN에서 동일하게 받아 쓰고 있다. 실제 차이는 **BJJ에 화자분리가 아예 없다**는 점(`voiceAnalysis.js`에 speaker/diariz 코드 0건)이고, 화자분리를 하는 순간 pyannote가 필요한데 이는 **HF에서만 게이트 배포**된다. 게이트가 파일 자체에 걸려 있어 수동 다운로드로 우회 불가.

## 조치

### 1. HF_TOKEN이 Python 프로세스에 도달하지 않는 문제 (선결)

`whisper-service/main.py`는 dotenv를 쓰지 않고 `os.environ`만 읽는데, pm2 `voicevault-whisper` 앱에 `env` 블록이 없어 `.env`의 값이 전달되지 않았다(`pm2 jlist`로 `HF_TOKEN=None` 실측). **토큰을 받기 전에 발견**해 `ecosystem.config.js`에 `.env` 파서(`readEnvFile`)+`pickNonEmpty`를 추가하고 `HF_TOKEN`/`DIARIZATION_MODEL`만 명시 주입하도록 수정. 더미 토큰 주입→전달 확인→`.env` md5 동일 복구로 검증.

> 토큰 값은 `.env`에만 존재하고 `ecosystem.config.js`(커밋 대상)에는 "읽어온다"는 코드만 남는다.

### 2. 토큰·라이선스 사전 검증

서비스를 재기동하기 **전에** 토큰과 게이트 접근권을 실측해, 실패 시 원인을 즉시 특정할 수 있게 했다.

- `GET /api/whoami-v2` → 유효, 계정 `brownjeon`
- `pyannote/segmentation-3.0` 가중치 → HTTP 206 (접근 가능)
- `pyannote/speaker-diarization-3.1` config → HTTP 206 (접근 가능)

### 3. torch 2.8 ↔ pyannote 3.4.0 역직렬화 비호환 (핵심 결함)

토큰은 통과해 모델을 정상 다운로드했으나(`~/.cache/torch/pyannote/`) 로딩에서 실패했다.

```
_pickle.UnpicklingError: Weights only load failed.
  Unsupported global: GLOBAL torch.torch_version.TorchVersion was not an allowed global by default
```

PyTorch 2.6부터 `torch.load`의 `weights_only` 기본값이 `False`→`True`로 바뀐 것이 원인.

**`weights_only=False`는 채택하지 않았다** — 체크포인트가 매번 외부(HF)에서 내려받는 신뢰 경계 밖 파일이라, 그렇게 열면 임의 코드 실행 경로가 열린다. 대신 로딩 오류를 따라가며 실제로 필요한 4개만 실측 확정해 명시 허용했다(전부 코드 실행 능력 없는 자료형):

| 클래스 | 성격 |
|---|---|
| `torch.torch_version.TorchVersion` | str 서브클래스(버전 문자열) |
| `pyannote.audio.core.task.Specifications` | dataclass |
| `pyannote.audio.core.task.Problem` | enum |
| `pyannote.audio.core.task.Resolution` | enum |

`main.py`에 `_allow_pyannote_safe_globals()` 추가. 버전이 올라 클래스 경로가 바뀌어도 죽지 않도록 개별 try/except로 감쌌다.

## 검증

| 항목 | 결과 |
|---|---|
| `/health` | `whisperLoaded:true, diarizationLoaded:true` |
| 순음(sine) 입력 | 발화 0건 — pyannote VAD가 "말소리 아님"으로 정상 기각 |
| 실제 대화 30초(pyannote 공식 튜토리얼 샘플) | **HTTP 200 / 11.1초 / 12구간 / 화자 3명 자동 식별** |
| 겹쳐 말하기 | 10.46~14.75s(SPEAKER_02)와 10.93s(SPEAKER_00) 중첩 검출 |
| pm2 영속화 | `pm2 save` 완료 |

> 순음으로 먼저 시험했을 때 0건이 나온 것을 "실패"로 판단하지 않고 VAD의 정상 동작으로 해석한 뒤, 진짜 음성으로 재검증한 것이 이 라운드의 검증 요점이다. 합성음만으로는 화자분리를 증명할 수 없다.

## ⚠️ 이 수정이 없었다면 — 업로드 경로 전체가 FAILED

`pipeline.ts:143`의 `await diarize(...)`에는 **try/catch가 없다.** 503이 그대로 던져지고 `pipeline.ts:194` catch가 받아 `Recording.status = 'FAILED'`로 마감한다(`pipeline.ts:215`).

즉 화자분리가 비활성인 동안에는 **모든 업로드가 예외 없이 FAILED로 끝났을 것**이다. 전사 청크가 아무리 잘 처리돼도 그 뒤 화자분리에서 죽으므로 `TranscriptSegment`가 한 건도 저장되지 않는다.

**오전 검증의 한계**: `POST /transcribe-chunk` 직접 호출이 200이었던 것으로 "전사 동작"을 보고했으나, 그것은 **엔드포인트 단위 검증**이었을 뿐 사용자가 실제로 쓰는 **업로드 경로를 증명하지 못했다**. 단일 엔드포인트 성공을 기능 성공으로 일반화한 것이 이번에 드러난 검증 공백이다.

→ 교훈: 파이프라인 중간 단계를 개별 호출로 검증했다면, **그 단계가 속한 전체 경로가 성공하는지를 따로 확인**해야 한다. [[task-014-live-browser-e2e]]의 업로드 시나리오가 이 확인을 담당한다.

## 후속 — 첫 실제 업로드가 실패해 결함 2건 추가 발견

사용자가 실제로 업로드하자 "업로드에 실패했습니다"로 끝났다. 조사 결과 **서로 다른 계층의 결함 2건**이 직렬로 걸려 있었다.

### 결함 A — nginx 업로드 크기 제한 (요청이 앱에 도달조차 못함)

`Recording` 레코드가 **0건**이라는 점에서 앱 도달 실패를 먼저 확정하고, 3단 비교로 차단 지점을 특정했다.

| 경로 | 크기 | 결과 |
|---|---|---|
| nginx 경유 | 2MB | **413** |
| 앱 직접(127.0.0.1:3008) | 2MB | 401 (본문 통과) |
| nginx 경유 | 10KB | 401 (통과) |

`client_max_body_size`가 vhost·전역 어디에도 없어 **nginx 기본값 1MB**가 적용되고 있었다. 앱은 500MB(`MAX_UPLOAD_MB`)까지 받도록 돼 있었으므로 설정 간 불일치였다. 음성 파일은 1MB를 거의 항상 넘는다.

**조치**: `client_max_body_size 512m` + `proxy_send_timeout/proxy_read_timeout 600s`(bjj.* vhost가 같은 modsecurity 구성에서 600m/600s로 대용량 업로드를 운영 중인 선례). 512m은 앱 상한(500MB)보다 크게 잡은 것으로, 초과 파일이 nginx의 빈 413 페이지가 아니라 앱의 한국어 안내로 거부되게 하기 위함이다.

**modsecurity 12.5MB(`SecRequestBodyLimit 13107200`)**는 추측으로 미리 손대지 않고 reload 후 실측으로 판정했다 — 2/12/20/50/100MB 전부 401(앱 도달)로 **차단하지 않음을 확인**. 검증 안 된 WAF 변경을 얹지 않은 판단이 맞았다.

### 결함 B — pm2 메모리 상한이 화자분리 로딩 전 기준 (파이프라인이 도중에 죽음)

크기 제한을 고친 뒤 업로드는 201로 통과했으나 파이프라인이 `FAILED`로 끝났다. 앱 로그에 `UND_ERR_SOCKET: other side closed`(8090으로 960,620바이트 전송, 응답 0바이트), whisper 로그에는 요청 처리 중 `Shutting down`. pm2 로그에서 원인이 확정됐다.

```
19:36:05 [PM2][WORKER] Process 12 restarted because it exceeds --max-memory-restart
         current_memory=2275860480 max_memory_limit=2147483648
```

`max_memory_restart: '2G'`는 Phase 0에서 **화자분리를 로딩하기 전** 기준으로 잡은 값이었다. pyannote가 올라가며 **대기 상태만으로 1,719MB(상한의 84%)**가 되어, 첫 추론에서 곧바로 초과했다. 즉 **화자분리 활성화가 만들어낸 신규 실패 모드**다.

**조치**: `max_memory_restart: '8G'`(가용 메모리 14GB). 누수 감지 안전망 역할은 유지하되 정상 추론을 죽이지 않는 값. 재검증 후 실측 2,392MB / 상한의 29%.

> ⚠️ 2.28GB는 **30초** 음원 기준이다. 상한(`MAX_RECORDING_MIN` 기본 60분)에 가까운 장시간 녹음의 피크는 미측정 — 첫 장시간 업로드 때 재확인 필요.

### ✅ 전체 경로 최초 완주

동일 음원 재업로드 → **TRANSCRIBED / 세그먼트 15개 / 화자 3명**, 화자 라벨이 세그먼트에 정상 결합.

```
  6.38s~ 7.38s [SPEAKER_01] Hello?
  8.38s~ 9.38s [SPEAKER_02] Oh, hello.
 14.38s~17.38s [SPEAKER_00] And I'm Sheila in Texas, originally from Chicago.
```

전문 441자 / 녹음 길이 30초 정확. 실패건은 신규 `DELETE /api/recordings/[id]`(task-015)로 정리해 그 기능도 함께 실측됐다.

**검증 방식**: 앱과 동일 경로(`.env`의 `JWT_SECRET`)로 OWNER 세션 토큰을 10분 만료로 발급해 인증 상태를 재현했고, 검증 후 토큰 파일은 삭제했다. 외부 IP가 이 호스트에서 헤어핀 NAT로 막혀 루프백+Host 헤더를 썼는데, nginx의 크기 제한·modsecurity를 그대로 통과하므로 검증 등가다.

## 남은 것

- **장시간(30분~60분) 녹음의 메모리 피크 실측** — 8G 상한이 충분한지 확인 필요.
- **한국어 음원 전사 품질 실측** — 검증은 영어 음원으로만 했다(`whisper medium`).
- **템플릿 AI 분석 → Obsidian 노트 생성까지의 후속 경로**는 아직 미검증 — 전사까지만 완주했다.
- `alignSpeakers.ts` 겹침 구간 배분 품질은 화자가 실제로 겹쳐 말하는 녹음으로 별도 평가 필요.
