/** @type {import('pm2').StartOptions} */
// 이 파일은 **릴리스 디렉토리 안에서 평가된다**: <base>/releases/<타임스탬프>/ecosystem.config.js
// (<base> = /home/brownjeon/apps/voicevault). 2026-09-18 컷오버로 운영이 NFS 편집 트리·
// node-local 미러에서 blue/green 릴리스 구조로 옮겨졌다.
//
// 왜 cwd 가 __dirname 인가
// -----------------------
// 종전에는 ~/.node-local/voicevault(미러)를 가리켰다. NFS 가 noexec 이고 Turbopack 이
// `turbopack.root` 밖으로 나가는 심볼릭 링크 resolve 를 거부해서 생긴 우회책이었다
// (scripts/sync-local.sh 주석·task-001 참고). 릴리스 경로는 **ext4 이고 node_modules 가
// 릴리스 안에 실제로 설치**되므로 두 제약이 모두 사라졌다.
//
// current 심볼릭 링크(<base>/current)가 아니라 __dirname 을 쓰는 이유가 중요하다.
// __dirname 은 Node 가 realpath 로 해석해 **구체적인 릴리스 경로**가 된다. cwd 에
// 'current' 문자열을 넣으면, 다음 배포로 심볼릭 링크가 옮겨간 뒤에도 pm2 에 적힌
// cwd 는 그대로라 "새 릴리스를 가리키는 것처럼" 보이지만 프로세스는 옛 코드를 돌린다 —
// 배포 스크립트가 이 상태를 감지하지 못해 **거짓 성공**이 된다(release.sh 의
// ensure_current_cwd 가 이 비교에 의존한다).
//
// 맥 로컬 개발은 이 파일을 쓰지 않는다 — `npm run dev`(sync-local + 미러)를 그대로 쓴다.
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
// ecosystem은 pm2가 앱을 띄우기 전에 평가되므로 여기서 만드는 것이 확실하다.
//
// 로그는 릴리스가 바뀌어도 이어져야 하므로 릴리스 **밖**의 <base>/shared/logs 에 둔다
// (deploy.yml 의 shared 목록에 logs 가 들어 있어 릴리스 안에서는 심볼릭 링크로 보인다).
// 릴리스 안에 두던 종전 방식에서 `git clean -fd`로 로그 디렉토리가 사라지던 문제도
// 함께 없어진다 — 이제 git 이 관리하는 트리 밖이다.
// 릴리스 안에서 평가될 때만 <base>/shared/logs 로 간다. 그 밖(예: 개발자가 프로젝트
// 루트에서 직접 pm2 start 한 경우)에서는 엉뚱한 상위 경로에 디렉토리를 만들지 않도록
// 자기 디렉토리 아래로 떨어뜨린다.
const IN_RELEASE = path.basename(path.dirname(__dirname)) === 'releases'
const LOG_DIR = IN_RELEASE
  ? path.resolve(__dirname, '../../shared/logs')
  : path.join(__dirname, 'logs')
fs.mkdirSync(LOG_DIR, { recursive: true })

module.exports = {
  apps: [
    {
      name: 'voicevault',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 0.0.0.0 -p 3008',
      // 이 ecosystem 이 놓인 릴리스 디렉토리. 위 헤더 주석 참고.
      cwd: __dirname,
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
      // torch/pyannote 등 의존성이 7.4GB라 **릴리스마다 설치하지 않는다** — 릴리스 밖의
      // 공유 자원으로 두고, requirements.txt 가 바뀌면 DB 마이그레이션과 같은 등급의
      // 별도 승인 작업으로 다룬다(deploy.yml §venv). 즉 롤백으로 되돌아가지 않는다.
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
