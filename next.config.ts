import type { NextConfig } from 'next'

// `outputFileTracingRoot`/`turbopack.root`를 명시하지 않으면 Next가 $HOME의 낯선
// package.json(홈 디렉토리에 있는 무관한 파일)을 보고 워크스페이스 루트를 잘못
// 추론한다 — StockInvest에서 이미 실측된 문제(next.config.js 주석 참고)와 동일 원인.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  distDir: '.next',
  outputFileTracingRoot: __dirname,
  // Next 16이 dev 서버 기동 시 cwd(=node-local 미러, scripts/sync-local.sh 참고)에
  // AGENTS.md/CLAUDE.md를 자동 생성하는 기능 — 이 프로젝트는 실제 CLAUDE.md가 NFS
  // 루트에 이미 있으므로 node-local에 혼동을 주는 중복 파일이 생기지 않게 끈다.
  agentRules: false,
  turbopack: {
    root: __dirname,
  },
}

export default nextConfig
