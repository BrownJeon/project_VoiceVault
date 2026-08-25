"""VoiceVault whisper-service — 상시구동 FastAPI (계획서 "STT + 화자분리" 절).

Phase 0 범위: `GET /health` 스텁만 구현한다. WhisperX/pyannote 모델 로딩과 실제
전사·화자분리 엔드포인트(`models.py`, `diarize.py`)는 Phase 1에서 analyst 스펙에
따라 채운다 — 지금 모델을 로딩하면 무거운 의존성(torch 등) 설치·다운로드 검증까지
이번 세션 범위를 넘어간다(task-001 지시사항).

ecosystem.config.js가 이 앱을 127.0.0.1에만 바인딩해 uvicorn으로 띄운다 — 내부망
전용이라 외부 인증은 두지 않는다(Next.js 앱이 localhost로만 호출).
"""

from fastapi import FastAPI

app = FastAPI(title="VoiceVault whisper-service")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
