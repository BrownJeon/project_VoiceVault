"""VoiceVault whisper-service — 상시구동 FastAPI.

Phase 1: task-002 analyst 진행기록 "공통 전제·API 표면"을 그대로 구현한다.
`POST /transcribe-chunk`(faster-whisper) · `POST /diarize`(pyannote.audio) · `GET /health`.

모델은 프로세스 시작 시 1회 로딩하는 전역 싱글턴이고, 실제 추론은 `asyncio.Lock`으로
직렬화해 CPU 한 워커가 겹쳐 돌지 않게 한다(analyst "공통 전제" — CPU-only, 코어 수
미상이라 동시 추론은 오히려 전체를 느리게 만든다).

⚠️ pip install/실제 모델 다운로드·기동 검증은 이번 세션 범위 밖이다(무거운 의존성,
`HF_TOKEN` 미설정 — task-002 "환경 제약" 절, Phase 0과 동일 원칙). 모델 로딩은 startup에서
시도하되 개별 try/except로 감싸 실패해도 프로세스가 죽지 않게 한다 — 이렇게 해야
자격증명이 채워지기 전에도 `/health`는 정상 응답하고 dev 서버가 계속 떠 있을 수 있다.
로딩 안 된 상태에서 관련 엔드포인트가 호출되면 503을 반환한다(developer.md 우선순위3
"외부 장애 시 graceful 응답"과 동일한 원칙을 모델 로딩 실패에도 적용).
"""

from __future__ import annotations

import asyncio
import logging
import os
import tempfile
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

logger = logging.getLogger("voicevault.whisper")
logging.basicConfig(level=logging.INFO)

# ── 설정 (env, analyst 확정값을 기본으로) ────────────────────────────────────
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "medium")
WHISPER_COMPUTE = os.environ.get("WHISPER_COMPUTE", "int8")
WHISPER_BEAM_SIZE = int(os.environ.get("WHISPER_BEAM_SIZE", "5"))
DIARIZATION_MODEL = os.environ.get("DIARIZATION_MODEL", "pyannote/speaker-diarization-3.1")
HF_TOKEN = (os.environ.get("HF_TOKEN") or "").strip() or None

# analyst 산출물3 확정값 — /diarize 폼 필드 미전달 시 서비스가 적용하는 기본값.
DEFAULT_MIN_SPEAKERS = 1
DEFAULT_MAX_SPEAKERS = 8

# task-011 [HIGH] 항목1 — asyncio.Lock 하나로 추론을 전부 직렬화하는 단일 프로세스라,
# 비정상적으로 큰 num_speakers/min_speakers/max_speakers(오타 포함)가 들어오면 그 한 요청이
# 다른 모든 사용자의 요청을 전부 블로킹한다. Next.js route.ts가 이미 1~20으로 막지만,
# 이 서비스는 그걸 신뢰하지 않고 자체 방어한다(developer.md 우선순위2 "클라이언트를
# 신뢰하지 않는 원칙 — 서버 양쪽 다").
MIN_SPEAKERS_BOUND = 1
MAX_SPEAKERS_BOUND = 20


class ModelState:
    """전역 싱글턴 모델 핸들 + 추론 직렬화 락."""

    def __init__(self) -> None:
        self.whisper_model = None  # faster_whisper.WhisperModel
        self.diarization_pipeline = None  # pyannote.audio.Pipeline
        self.lock = asyncio.Lock()


state = ModelState()


def _load_whisper_model():
    from faster_whisper import WhisperModel

    logger.info("faster-whisper 모델 로딩 시작: model=%s compute=%s", WHISPER_MODEL, WHISPER_COMPUTE)
    return WhisperModel(WHISPER_MODEL, device="cpu", compute_type=WHISPER_COMPUTE)


# PyTorch 2.6부터 `torch.load`의 weights_only 기본값이 False→True로 바뀌었는데,
# pyannote 3.4.0 체크포인트는 순수 텐서 외에 아래 4개 클래스를 함께 직렬화해두고 있어
# 기본 허용목록에 걸린다(2026-08-27 torch 2.8.0+cu128 / pyannote.audio 3.4.0에서
# `_pickle.UnpicklingError: Weights only load failed` 실측).
#
# 해결책으로 `weights_only=False`를 쓰면 체크포인트가 임의 코드를 실행할 수 있게 되므로
# 채택하지 않는다 — 이 파일들은 매번 외부(HuggingFace)에서 내려받는 것이라 신뢰 경계
# 밖이다. 대신 실제로 필요한 4개만 명시 허용한다. 전부 코드 실행 능력이 없는 자료형이다:
#   - TorchVersion   : str 서브클래스(버전 문자열)
#   - Specifications : dataclass(태스크 메타데이터)
#   - Problem/Resolution : enum
# 필요한 목록은 로딩 오류 메시지를 따라 하나씩 추가해가며 실측 확정했다.
_PYANNOTE_SAFE_GLOBALS = [
    ("torch.torch_version", "TorchVersion"),
    ("pyannote.audio.core.task", "Specifications"),
    ("pyannote.audio.core.task", "Problem"),
    ("pyannote.audio.core.task", "Resolution"),
]


def _allow_pyannote_safe_globals():
    """체크포인트 역직렬화에 필요한 클래스만 torch 허용목록에 등록한다.

    pyannote/torch 버전이 올라가 클래스 경로가 바뀌더라도 여기서 죽지 않게 개별로
    감싼다 — 실제 필요 여부는 어차피 아래 from_pretrained가 판정한다.
    """
    import importlib

    import torch

    resolved = []
    for module_path, name in _PYANNOTE_SAFE_GLOBALS:
        try:
            resolved.append(getattr(importlib.import_module(module_path), name))
        except (ImportError, AttributeError):
            logger.warning("safe_globals 등록 건너뜀(경로 변경 가능성): %s.%s", module_path, name)
    if resolved:
        torch.serialization.add_safe_globals(resolved)


def _load_diarization_pipeline():
    from pyannote.audio import Pipeline

    if not HF_TOKEN:
        raise RuntimeError("HF_TOKEN이 설정되지 않아 diarization 모델을 로딩할 수 없습니다")
    _allow_pyannote_safe_globals()
    logger.info("pyannote diarization 파이프라인 로딩 시작: %s", DIARIZATION_MODEL)
    return Pipeline.from_pretrained(DIARIZATION_MODEL, use_auth_token=HF_TOKEN)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        state.whisper_model = _load_whisper_model()
        logger.info("faster-whisper 모델 로딩 완료")
    except Exception:
        logger.exception("faster-whisper 모델 로딩 실패 — /transcribe-chunk는 503을 반환합니다")

    try:
        state.diarization_pipeline = _load_diarization_pipeline()
        logger.info("pyannote diarization 파이프라인 로딩 완료")
    except Exception:
        logger.exception("pyannote 파이프라인 로딩 실패 — /diarize는 503을 반환합니다")

    yield


app = FastAPI(title="VoiceVault whisper-service", lifespan=lifespan)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "whisperLoaded": state.whisper_model is not None,
        "diarizationLoaded": state.diarization_pipeline is not None,
    }


# ── 요청/응답 스키마 (task-002 analyst 스펙 그대로) ──────────────────────────


class TranscriptSegmentOut(BaseModel):
    startSec: float
    endSec: float
    text: str


class TranscribeChunkResponse(BaseModel):
    language: str
    languageProbability: float
    durationSec: float
    segments: list[TranscriptSegmentOut]


class DiarizeTurnOut(BaseModel):
    startSec: float
    endSec: float
    label: str


class DiarizeResponse(BaseModel):
    durationSec: float
    labels: list[str]
    turns: list[DiarizeTurnOut]


def _round3(value: float) -> float:
    return round(value, 3)


def _wav_duration_sec(path: str) -> float:
    """stdlib `wave`만으로 길이를 잰다 — ffmpeg 정규화 산출물이 PCM WAV라는 전제
    (`pipeline.ts`가 `-c:a pcm_s16le`로 인코딩)라 ffprobe 같은 추가 런타임 의존성 없이도
    충분하다."""
    with wave.open(path, "rb") as wf:
        frames = wf.getnframes()
        rate = wf.getframerate()
        if rate <= 0:
            return 0.0
        return frames / float(rate)


async def _save_upload(file: UploadFile, suffix: str = ".wav") -> str:
    fd, path = tempfile.mkstemp(suffix=suffix, prefix="vv-")
    try:
        with os.fdopen(fd, "wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
    except Exception:
        Path(path).unlink(missing_ok=True)
        raise
    return path


def _run_transcribe(path: str, language: Optional[str]) -> tuple[list[TranscriptSegmentOut], object]:
    """동기 추론 본체 — CPU 바운드라 `asyncio.to_thread`로 이벤트루프를 막지 않는다."""
    segments_iter, info = state.whisper_model.transcribe(
        path,
        language=language,
        beam_size=WHISPER_BEAM_SIZE,
        vad_filter=True,
        condition_on_previous_text=False,
        word_timestamps=False,
    )
    segments_out: list[TranscriptSegmentOut] = []
    for seg in segments_iter:
        text = (seg.text or "").strip()
        if not text:
            continue
        segments_out.append(TranscriptSegmentOut(startSec=_round3(seg.start), endSec=_round3(seg.end), text=text))
    return segments_out, info


@app.post("/transcribe-chunk", response_model=TranscribeChunkResponse)
async def transcribe_chunk(
    file: UploadFile = File(...),
    language: Optional[str] = Form(None),
) -> TranscribeChunkResponse:
    if state.whisper_model is None:
        raise HTTPException(status_code=503, detail="whisper model not loaded")

    tmp_path = await _save_upload(file)
    try:
        async with state.lock:
            segments_out, info = await asyncio.to_thread(_run_transcribe, tmp_path, language)
        duration = _wav_duration_sec(tmp_path)
        return TranscribeChunkResponse(
            language=info.language,
            languageProbability=float(info.language_probability),
            durationSec=_round3(duration),
            segments=segments_out,
        )
    finally:
        Path(tmp_path).unlink(missing_ok=True)


def _check_speaker_bound(name: str, value: Optional[int]) -> None:
    """1~20 상한 밖이면 422로 거부(task-011 [HIGH] 항목1 — route.ts 방어와 별개로 이
    서비스 자신도 방어). 값이 없으면(None) 통과 — 필수 파라미터가 아니다."""
    if value is None:
        return
    if value < MIN_SPEAKERS_BOUND or value > MAX_SPEAKERS_BOUND:
        raise HTTPException(
            status_code=422,
            detail=f"{name}은(는) {MIN_SPEAKERS_BOUND}~{MAX_SPEAKERS_BOUND} 사이여야 합니다",
        )


def _run_diarize(path: str, kwargs: dict) -> list[DiarizeTurnOut]:
    diarization = state.diarization_pipeline(path, **kwargs)
    turns: list[DiarizeTurnOut] = []
    for turn, _, label in diarization.itertracks(yield_label=True):
        turns.append(DiarizeTurnOut(startSec=_round3(turn.start), endSec=_round3(turn.end), label=str(label)))
    return turns


@app.post("/diarize", response_model=DiarizeResponse)
async def diarize(
    file: UploadFile = File(...),
    num_speakers: Optional[int] = Form(None),
    min_speakers: Optional[int] = Form(None),
    max_speakers: Optional[int] = Form(None),
) -> DiarizeResponse:
    if state.diarization_pipeline is None:
        raise HTTPException(status_code=503, detail="diarization model not loaded")

    _check_speaker_bound("num_speakers", num_speakers)
    _check_speaker_bound("min_speakers", min_speakers)
    _check_speaker_bound("max_speakers", max_speakers)

    tmp_path = await _save_upload(file)
    try:
        kwargs: dict = {}
        if num_speakers is not None:
            # 정확한 화자 수가 있으면 최우선 — min/max는 무시(analyst 스펙).
            kwargs["num_speakers"] = num_speakers
        else:
            kwargs["min_speakers"] = min_speakers if min_speakers is not None else DEFAULT_MIN_SPEAKERS
            kwargs["max_speakers"] = max_speakers if max_speakers is not None else DEFAULT_MAX_SPEAKERS

        async with state.lock:
            turns = await asyncio.to_thread(_run_diarize, tmp_path, kwargs)
        duration = _wav_duration_sec(tmp_path)

        turns.sort(key=lambda t: t.startSec)
        labels: list[str] = []
        seen: set[str] = set()
        for t in turns:
            if t.label not in seen:
                seen.add(t.label)
                labels.append(t.label)

        return DiarizeResponse(durationSec=_round3(duration), labels=labels, turns=turns)
    finally:
        Path(tmp_path).unlink(missing_ok=True)
