/** @type {import('pm2').StartOptions} */
// TradingInvest/TheThinker ecosystem.config.js 형식 이식. `next start`는 반드시
// ~/.node-local/voicevault(node_modules가 실제로 존재하는 곳)에서 실행해야 한다 —
// Turbopack이 `turbopack.root` 밖으로 나가는 심볼릭 링크(NFS 프로젝트 루트의
// node_modules)의 resolve를 거부하는 문제를 `npm run build`에서 실측했다(scripts/
// sync-local.sh 주석·task-001 Developer 진행 기록 참고). 배포 시 `npm run build`가
// 이미 node-local을 최신 소스로 동기화해 두므로, pm2는 그 결과물을 그대로 기동한다.
const fs = require('node:fs')
const path = require('node:path')

// whisper-service(main.py)는 dotenv를 쓰지 않고 os.environ만 읽는다. Next.js는 cwd의
// .env를 자동 로드하지만 Python 프로세스는 그렇지 않아서, .env에 HF_TOKEN을 넣어도
// pm2 프로세스 환경에는 전달되지 않았다(2026-08-27 `pm2 jlist`로 HF_TOKEN=None 실측).
// 여기서 .env를 직접 읽어 whisper 앱 env로 명시 주입한다 — 토큰 값 자체는 .env에만
// 존재하고 이 파일에는 남지 않는다(ecosystem.config.js는 커밋 대상).
function readEnvFile(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line)
    if (!m) continue
    let v = m[2].trim()
    if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) {
      v = v.slice(1, -1)
    }
    out[m[1]] = v
  }
  return out
}

// 값이 빈 문자열이면 키 자체를 넘기지 않는다 — main.py는 빈 HF_TOKEN을 None으로
// 정규화하므로 동작은 같지만, /health의 diarizationLoaded=false 원인을 추적할 때
// "키가 없다"와 "키가 비었다"를 구분할 수 있게 둔다.
function pickNonEmpty(src, keys) {
  const out = {}
  for (const k of keys) {
    if (src[k]) out[k] = src[k]
  }
  return out
}

const dotenv = readEnvFile(path.join(__dirname, '.env'))

// pm2는 out_file/error_file의 **상위 디렉토리를 만들어 주지 않는다** — 없으면 로그
// 파일을 열지 못해 기동에 실패하고, 하필 그 실패 자체가 로그로 남지 않아 어떤 로그
// 파일에도 흔적이 없다(2026-09-02 실장애: 204회 크래시 루프, 사용자가 502로 발견).
//
// 그 디렉토리는 `~/.node-local/voicevault/`(git 클론) 안에 있고 추적되지도 무시되지도
// 않아, 그 안에서 `git clean -fd`를 돌리면 지워진다 — `git clean -nd`가 "logs/ 제거할
// 예정"이라고 직접 답한다. 즉 정상 작업 중에 언제든 다시 사라질 수 있다.
//
// ecosystem은 pm2가 앱을 띄우기 전에 평가되므로 여기서 만드는 것이 확실하다.
// .gitignore에도 넣었지만 그것만으로는 `git clean -fdx`를 막지 못한다 — 두 겹으로 둔다.
const LOG_DIR = `${process.env.HOME}/.node-local/voicevault/logs`
fs.mkdirSync(LOG_DIR, { recursive: true })

module.exports = {
  apps: [
    {
      name: 'voicevault',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 0.0.0.0 -p 3008',
      cwd: `${process.env.HOME}/.node-local/voicevault`,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: '3008',
      },
      out_file: `${LOG_DIR}/pm2-out.log`,
      error_file: `${LOG_DIR}/pm2-err.log`,
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
    {
      name: 'voicevault-whisper',
      // whisper-service 전용 Python venv (2026-08-27 실측·기동 완료).
      // NFS는 noexec이 아니지만 node_modules 관례와 동일하게 로컬 디스크에 둔다 —
      // torch/pyannote 등 의존성이 7.4GB라 NFS에 두면 I/O·백업 부담이 크다.
      // 설치: ~/.node-local/voicevault-whisper/venv/bin/pip install -r whisper-service/requirements.txt
      // ⚠️ HF_TOKEN이 비어 있으면 화자분리(pyannote)만 비활성되고 전사는 정상 동작한다
      //    (main.py가 두 모델을 각각 try/except로 로딩) — /health의 diarizationLoaded로 확인.
      script: `${process.env.HOME}/.node-local/voicevault-whisper/venv/bin/uvicorn`,
      args: 'main:app --host 127.0.0.1 --port 8090',
      interpreter: 'none',
      cwd: `${__dirname}/whisper-service`,
      instances: 1,
      autorestart: true,
      watch: false,
      // 2026-08-27: '2G'는 Phase 0에서 화자분리 로딩 전 기준으로 잡은 값이라, pyannote를
      // 켜자 대기 상태만으로 1.7GB(상한의 84%)를 쓰고 첫 추론에서 2.28GB로 초과 →
      // pm2가 요청 처리 도중 프로세스를 죽여 업로드가 FAILED로 끝났다(pm2.log 실측:
      // current_memory=2275860480 max=2147483648). 누수 감지용 안전망 역할은 유지하되
      // 정상 추론을 죽이지 않도록 상향한다 — 서버 가용 메모리는 14GB.
      // ⚠️ 위 2.28GB는 30초 음원 기준이다. 상한(MAX_RECORDING_MIN, 기본 60분)에 가까운
      //    장시간 녹음의 실제 피크는 아직 미측정 — 첫 장시간 업로드 때 재확인할 것.
      max_memory_restart: '8G',
      // HF_TOKEN이 채워지면 재기동만으로 화자분리가 켜진다(/health diarizationLoaded).
      env: pickNonEmpty(dotenv, ['HF_TOKEN', 'DIARIZATION_MODEL']),
      out_file: `${LOG_DIR}/whisper-out.log`,
      error_file: `${LOG_DIR}/whisper-err.log`,
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
}
