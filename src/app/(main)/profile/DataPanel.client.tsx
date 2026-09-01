'use client'

/**
 * /profile ⑤ 내 데이터 — 내보내기 + 위험 구역(사양 §3·§4, 문구 §7 ⑤).
 *
 * ## 다운로드는 평범한 내비게이션이다 (§3-4)
 *
 * `<a href download>`이지 `fetch`+Blob이 아니다 — 후자는 100MB를 JS 메모리에 통째로 올린다.
 * 세션 쿠키가 SameSite=Lax라 same-site GET에 실리므로 인증도 그대로 통과한다.
 *
 * ## 진행 표시를 만들지 않는다 (§3-4 · Leader §12-R 추가 지시)
 *
 * 내비게이션 방식이라 앱은 다운로드가 **끝났는지 알 수 없다.** 스피너나 버튼 비활성화를 두면
 * 이미 끝났는데도 도는 **가짜 진행 표시**가 된다. 그 역할은 아래 안내 문구가 대신한다.
 *
 * ## 413은 사전 판정으로만 노출된다
 *
 * 같은 이유로 내비게이션 응답의 상태코드를 JS가 읽을 수 없다. 다만 이 화면은 서버에서 이미
 * 음성 원본 stat 합계를 받아오므로, 가드를 넘는 것이 **미리** 확정된 경우에 한해 §7의 413
 * 문구를 그대로 보여주고 '음성 원본 포함'을 잠근다(추측이 아니라 실측값 기반 판정).
 *
 * ## 「보관 위치」는 서버 보관 사실만 적는다 (task-026 R2 → 2026-09-01 사용자 지시)
 *
 * 원래 요구는 "서버 보관 / 로컬 보관을 고를 수 있게"였으나 **고르게 만들 수 없다**:
 * 전사·AI 분석이 서버 자원을 쓰므로 서버 보관은 회피 불가고, 웹앱은 Android Chrome에
 * `showDirectoryPicker()`가 없어 휴대폰 폴더를 지정할 수도 없다. 라디오/토글과 `User`
 * 컬럼을 두면 "설정했는데 아무 일도 안 일어나는" 상태가 된다.
 *
 * 그래서 task-026은 저장 상태 없이 두 방식을 나란히 설명하는 카드로 만들었는데, 사용자가
 * 실기기에서 보고 **"선택할 수 있는 게 아니지?"**라고 지적했다. 맞는 지적이다 — 고를 수
 * 없는 것을 선택지처럼 나란히 두면 그 자체가 오해를 만든다. 지시에 따라 「로컬 보관」
 * 카드를 제거하고 **서버에 보관된다는 사실만** 남겼다.
 *
 * 내려받기 기능 자체는 그대로 둔다 — 보관 위치의 선택지가 아니라 **사본을 받는 별개
 * 기능**이며, 아래 「내려받기」 블록이 그 자리를 갖는다. 여기서 다시 설명하지 않는다.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

const CONFIRM_PHRASE = '전체삭제'

const STORAGE_LOCATIONS = [
  '음성 원본 — 서버 파일 저장소',
  '전사·분석·메타데이터 — 데이터베이스',
  '지식 노트 — Obsidian 저장소',
  '검색 색인 — 벡터 데이터베이스',
]

export interface DataCounts {
  recordings: number
  knowledgeSources: number
  notebooks: number
  tags: number
}

export default function DataPanel({
  counts,
  audioSizeLabel,
  audioTooLarge,
  runningCount,
}: {
  counts: DataCounts
  audioSizeLabel: string
  audioTooLarge: boolean
  runningCount: number
}) {
  const router = useRouter()
  const [includeAudio, setIncludeAudio] = useState(!audioTooLarge)
  const [confirmInput, setConfirmInput] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteDone, setDeleteDone] = useState(false)

  const wantsAudio = includeAudio && !audioTooLarge
  const exportHref = wantsAudio ? '/api/profile/export?audio=1' : '/api/profile/export'

  async function handleDelete() {
    setDeleting(true)
    setDeleteError(null)
    setDeleteDone(false)
    try {
      const res = await fetch('/api/profile/data', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: CONFIRM_PHRASE }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean }
      if (!res.ok || !data.ok) {
        setDeleteError('삭제 중 오류가 발생했습니다. 같은 작업을 다시 실행하면 이어서 정리됩니다.')
        return
      }
      setDeleteDone(true)
      setConfirmInput('')
      router.refresh()
    } catch {
      setDeleteError('삭제 중 오류가 발생했습니다. 같은 작업을 다시 실행하면 이어서 정리됩니다.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
      <h2 className="text-sm font-semibold text-fg">내 데이터</h2>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-medium text-fg">보관 위치</h3>

        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-muted p-4">
          <p className="text-sm text-fg-muted">내 데이터는 모두 서버에 보관됩니다.</p>
          <ul className="flex flex-col gap-1 text-sm text-fg-muted">
            {STORAGE_LOCATIONS.map((line) => (
              <li key={line}>· {line}</li>
            ))}
          </ul>
          <p className="text-sm text-fg-muted">
            전사와 AI 분석이 서버에서 실행되기 때문에 서버 보관은 끌 수 없습니다.
          </p>
        </div>

        <p className="text-sm text-fg-muted">아래에서 언제든지 내 데이터를 파일로 내려받거나 삭제할 수 있습니다.</p>
        <p className="text-sm text-fg-muted">
          녹음 {counts.recordings}개 · 지식 소스 {counts.knowledgeSources}개 · 노트북 {counts.notebooks}개 · 태그{' '}
          {counts.tags}개
        </p>
      </div>

      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="text-sm font-medium text-fg">내려받기</h3>
        <label className={`${TOUCH_TARGET} w-fit cursor-pointer justify-start gap-2 text-sm text-fg-muted`}>
          <input
            type="checkbox"
            checked={wantsAudio}
            disabled={audioTooLarge}
            onChange={(e) => setIncludeAudio(e.target.checked)}
            className="size-4"
          />
          음성 원본 포함 (약 {audioSizeLabel})
        </label>

        {audioTooLarge && (
          <p className="text-sm text-red-600 dark:text-red-400">
            내보내기 용량이 너무 큽니다. &apos;음성 원본 포함&apos;을 해제하고 다시 시도해주세요.
          </p>
        )}

        <a
          href={exportHref}
          download
          className={`${TOUCH_TARGET} w-fit rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}
        >
          내 데이터 내려받기 (ZIP)
        </a>

        <p className="text-sm text-fg-muted">
          데이터 양에 따라 다운로드에 몇 분이 걸릴 수 있습니다. 다운로드가 시작되면 이 화면을 벗어나도 계속
          진행됩니다.
        </p>
        {/* 최상위가 계정별 고정 이름(`users/<userId>/`)이 되면서, 여러 번 받았을 때 서로를
            덮어쓰지 않게 하는 장치는 파일명의 날짜·시각뿐이다(route.ts `downloadStem`).
            사용자가 그걸 알아야 압축 해제 시 무엇이 합쳐지는지 예측할 수 있다. */}
        <p className="text-sm text-fg-muted">
          파일 이름에는 내려받은 날짜·시각이 들어갑니다(<code className="text-xs">voicevault-export-날짜-시각.zip</code>).
          압축을 풀 때 같은 계정의 이전 사본 위에 풀면 더 최신 내용으로 덮어써집니다.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-950">
        <h3 className="text-sm font-semibold text-red-700 dark:text-red-300">전체 데이터 삭제</h3>
        <p className="text-sm text-red-700 dark:text-red-300">
          모든 녹음·전사·분석·노트·지식 소스·태그·컬렉션·Ask 대화가 서버에서 영구히 삭제되며, 공유 링크도 모두
          무효화됩니다. 이 작업은 되돌릴 수 없습니다. 결제·사용량 기록은 보관됩니다.
        </p>
        <p className="text-sm text-red-700 dark:text-red-300">삭제하기 전에 필요한 데이터를 먼저 내려받아 두세요.</p>
        {runningCount > 0 && (
          <p className="text-sm text-red-700 dark:text-red-300">
            진행 중인 전사·분석 {runningCount}건도 함께 취소됩니다.
          </p>
        )}

        <label className="flex flex-col gap-1 text-sm text-red-700 dark:text-red-300">
          계속하려면 아래에 &apos;{CONFIRM_PHRASE}&apos;를 입력하세요.
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-red-200 px-3 text-sm dark:border-red-800`}
            value={confirmInput}
            onChange={(e) => setConfirmInput(e.target.value)}
            autoComplete="off"
          />
        </label>

        {deleteError && <p className="text-sm text-red-700 dark:text-red-300">{deleteError}</p>}
        {deleteDone && !deleteError && (
          <p className="text-sm text-red-700 dark:text-red-300">삭제가 완료되었습니다.</p>
        )}

        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting || confirmInput !== CONFIRM_PHRASE}
          // 파괴적 버튼은 앱의 기존 관례 그대로다(`RecordingDetail`·`KnowledgeDetail`의 삭제 버튼과
          // 동일한 클래스). 새 색 조합(solid red + white)을 만들면 라운드 A가 없앤 하드코딩 색이
          // 되돌아온다 — 강조는 색이 아니라 확인 입력 게이트가 담당한다.
          className={`${TOUCH_TARGET} w-fit rounded-md border border-red-300 px-4 text-sm font-medium text-red-600 disabled:opacity-50 dark:border-red-700 dark:text-red-400`}
        >
          {deleting ? '삭제 중…' : '영구 삭제'}
        </button>
      </div>
    </section>
  )
}
