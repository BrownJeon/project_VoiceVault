/** @type {import('pm2').StartOptions} */
// TradingInvest/TheThinker ecosystem.config.js 형식 이식. `next start`는 반드시
// ~/.node-local/voicevault(node_modules가 실제로 존재하는 곳)에서 실행해야 한다 —
// Turbopack이 `turbopack.root` 밖으로 나가는 심볼릭 링크(NFS 프로젝트 루트의
// node_modules)의 resolve를 거부하는 문제를 `npm run build`에서 실측했다(scripts/
// sync-local.sh 주석·task-001 Developer 진행 기록 참고). 배포 시 `npm run build`가
// 이미 node-local을 최신 소스로 동기화해 두므로, pm2는 그 결과물을 그대로 기동한다.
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
      out_file: `${process.env.HOME}/.node-local/voicevault/logs/pm2-out.log`,
      error_file: `${process.env.HOME}/.node-local/voicevault/logs/pm2-err.log`,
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
      max_memory_restart: '2G',
      out_file: `${process.env.HOME}/.node-local/voicevault/logs/whisper-out.log`,
      error_file: `${process.env.HOME}/.node-local/voicevault/logs/whisper-err.log`,
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
}
