'use client'

/**
 * /admin/keys — ExternalApiKey 발급/폐기/목록(OWNER 전용). task-007 developer 담당.
 *
 * 이 프로젝트의 다른 페이지들과 동일하게 페이지 자체는 인증을 검사하지 않는다 — API
 * 라우트(`/api/admin/keys`)가 세션+role을 강제하고, 이 페이지는 401/403 응답을 그대로
 * 메시지로 보여준다(`/search`, `/templates` 등 기존 페이지와 동일 컨벤션).
 *
 * 평문 키는 발급 직후 응답에서만 오므로 `justCreatedKey` state로 딱 1회, 이 화면을
 * 벗어나거나 새로고침하면 사라지도록 최소 수명으로 보관한다(어디에도 영속 저장하지 않음).
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface NotebookOption {
  id: string
  name: string
}

interface ApiKeyItem {
  id: string
  projectName: string
  allowedNotebookIds: string[] | null
  allowedTags: string[] | null
  rpm: number | null
  rpd: number | null
  canPublish: boolean
  createdAt: string
  revokedAt: string | null
}

function scopeLabel(list: string[] | null): string {
  return list && list.length > 0 ? list.join(', ') : '전체 허용(무제한)'
}

export default function AdminKeysPage() {
  const [keys, setKeys] = useState<ApiKeyItem[] | null>(null)
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)

  const [projectName, setProjectName] = useState('')
  const [allowedNotebookIds, setAllowedNotebookIds] = useState('')
  const [allowedTags, setAllowedTags] = useState('')
  const [rpm, setRpm] = useState('')
  const [rpd, setRpd] = useState('')
  const [canPublish, setCanPublish] = useState(false)
  const [saving, setSaving] = useState(false)

  const [justCreatedKey, setJustCreatedKey] = useState<string | null>(null)

  // 마운트 시 1회 로딩 — 기존 페이지들(`NotebookDetail.client.tsx` 등)과 동일하게 effect
  // 로컬 함수 + `cancelled` 가드 패턴을 그대로 따른다(effect 밖에 정의한 함수를 effect에서
  // 호출하는 형태는 `react-hooks/set-state-in-effect` 린트 규칙에 걸린다 — 생성/폐기 이후
  // 갱신은 아래 핸들러들이 응답으로 받은 데이터로 로컬 state를 직접 갱신해 해결한다).
  useEffect(() => {
    let cancelled = false

    async function loadKeys() {
      try {
        const res = await fetch('/api/admin/keys', { cache: 'no-store' })
        if (cancelled) return
        if (res.status === 401 || res.status === 403) {
          setForbidden(true)
          return
        }
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; apiKeys?: ApiKeyItem[]; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.apiKeys) {
          setError(data.error || '목록을 불러오지 못했습니다')
          return
        }
        setKeys(data.apiKeys)
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }

    // 노트북 ID 참고용 — 이 화면을 여는 OWNER 본인 소유 노트북만 보여준다(다른
    // 사용자의 노트북을 대외 API에 노출하려면 ID를 직접 입력해야 한다).
    async function loadNotebooks() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookOption[] }
        if (!cancelled && data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 참고용 목록일 뿐이라 실패해도 조용히 무시(폼 자체는 ID 직접 입력으로 계속 쓸 수 있음).
      }
    }

    void loadKeys()
    void loadNotebooks()
    return () => {
      cancelled = true
    }
  }, [])

  function parseCommaList(raw: string): string[] | undefined {
    const items = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    return items.length > 0 ? items : undefined
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!projectName.trim()) {
      setError('projectName은 필수입니다')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: projectName.trim(),
          allowedNotebookIds: parseCommaList(allowedNotebookIds),
          allowedTags: parseCommaList(allowedTags),
          rpm: rpm.trim() ? Number(rpm) : undefined,
          rpd: rpd.trim() ? Number(rpd) : undefined,
          canPublish,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; key?: string; apiKey?: ApiKeyItem; error?: string }
      if (!res.ok || !data.ok || !data.key || !data.apiKey) {
        setError(data.error || '발급에 실패했습니다')
        return
      }
      setJustCreatedKey(data.key)
      // 목록을 다시 불러오지 않고(위 effect 재사용 금지 사유 참고) 응답으로 받은 새 키를
      // 로컬 state 맨 앞에 바로 추가한다.
      const created = data.apiKey
      setKeys((prev) => (prev ? [created, ...prev] : [created]))
      setProjectName('')
      setAllowedNotebookIds('')
      setAllowedTags('')
      setRpm('')
      setRpd('')
      setCanPublish(false)
    } catch {
      setError('발급 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function handleRevoke(id: string) {
    if (!window.confirm('이 키를 폐기하시겠습니까? 이후 이 키로는 어떤 요청도 통과하지 못합니다.')) return
    try {
      const res = await fetch(`/api/admin/keys/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; apiKey?: { id: string; revokedAt: string }; error?: string }
      if (!res.ok || !data.ok || !data.apiKey) {
        setError(data.error || '폐기에 실패했습니다')
        return
      }
      const revokedAt = data.apiKey.revokedAt
      setKeys((prev) => prev?.map((k) => (k.id === id ? { ...k, revokedAt } : k)) ?? prev)
    } catch {
      setError('폐기 중 오류가 발생했습니다')
    }
  }

  if (forbidden) {
    // task-023 B-5 정책 예외(의도) — 이 막다른 화면에는 `BackLink`를 두지 않는다. 목록→상세
    // 관계의 상세가 아니라 네비게이션에서 바로 오는 최상위 화면이라 "돌아갈 목록"이 없다.
    // 복귀 수단은 B-2에서 sticky가 된 상단 바(모바일은 햄버거)이며 항상 화면에 남아 있다.
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <h1 className="text-xl font-semibold text-fg">지식 API 키 관리</h1>
        <p className="text-sm text-red-600 dark:text-red-400">OWNER 계정만 접근할 수 있습니다.</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div>
        <h1 className="text-xl font-semibold text-fg">지식 API 키 관리</h1>
        <p className="mt-1 text-sm text-fg-subtle">
          다른 프로젝트가 <code>X-API-Key</code>로 <code>/v1/knowledge/search</code>·
          <code>/v1/knowledge/publish</code>를 호출할 때 쓰는 키를 발급·폐기합니다.
        </p>
      </div>

      {justCreatedKey && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 p-4">
          <p className="text-sm font-medium text-amber-800 dark:text-amber-200">발급된 키 — 지금 복사하세요. 다시 볼 수 없습니다.</p>
          <code className="break-all rounded-md bg-surface px-3 py-2 text-sm text-fg">{justCreatedKey}</code>
          <button
            type="button"
            onClick={() => setJustCreatedKey(null)}
            className={`${TOUCH_TARGET} self-start rounded-md bg-accent px-3 text-xs font-medium text-accent-fg`}
          >
            확인했습니다
          </button>
        </div>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <form onSubmit={handleCreate} className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold text-fg">새 키 발급</h2>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">프로젝트명</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="예: bjj-trainning"
            required
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">허용 노트북 ID (쉼표 구분, 비우면 내 모든 노트북 허용)</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={allowedNotebookIds}
            onChange={(e) => setAllowedNotebookIds(e.target.value)}
            placeholder="비우면 이 키가 내(발급자) 계정의 모든 노트북에 접근할 수 있습니다"
          />
          <span className="text-xs text-fg-subtle">
            이 키는 항상 발급자(현재 로그인 계정)의 데이터만 대상으로 합니다 — 다른 사용자
            데이터는 이 필드를 비워도 노출되지 않습니다.
          </span>
          {notebooks.length > 0 && (
            <span className="text-xs break-all text-fg-subtle">
              참고(내 노트북): {notebooks.map((n) => `${n.name}=${n.id}`).join(' · ')}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">허용 태그 (쉼표 구분, 비우면 전체 허용)</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={allowedTags}
            onChange={(e) => setAllowedTags(e.target.value)}
            placeholder="예: project.bjj, public.*"
          />
        </label>

        <div className="flex flex-col gap-4 sm:flex-row">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-fg-muted">분당 요청 한도(rpm)</span>
            <input
              type="number"
              min={1}
              className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
              value={rpm}
              onChange={(e) => setRpm(e.target.value)}
              placeholder="기본 60"
            />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-fg-muted">일당 요청 한도(rpd)</span>
            <input
              type="number"
              min={1}
              className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
              value={rpd}
              onChange={(e) => setRpd(e.target.value)}
              placeholder="기본 5000"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={canPublish} onChange={(e) => setCanPublish(e.target.checked)} />
          <span className="font-medium text-fg-muted">게시(publish) 허용 — 끄면 검색(search)만 가능</span>
        </label>

        <button
          type="submit"
          disabled={saving}
          className={`${TOUCH_TARGET} self-start rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {saving ? '발급 중…' : '키 발급'}
        </button>
      </form>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-fg">발급된 키 목록</h2>
        {!keys && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
        {keys && keys.length === 0 && <p className="text-sm text-fg-subtle">발급된 키가 없습니다.</p>}
        {keys && keys.length > 0 && (
          <ul className="flex flex-col gap-3">
            {keys.map((k) => (
              <li key={k.id} className="rounded-lg border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 break-words">
                    <span className="font-medium text-fg">{k.projectName}</span>
                    {k.revokedAt && <span className="ml-2 rounded-full bg-red-100 dark:bg-red-900 px-2 py-0.5 text-xs text-red-700 dark:text-red-300">폐기됨</span>}
                    {k.canPublish && !k.revokedAt && (
                      <span className="ml-2 rounded-full bg-blue-100 dark:bg-blue-900 px-2 py-0.5 text-xs text-blue-700 dark:text-blue-300">publish 허용</span>
                    )}
                  </div>
                  {!k.revokedAt && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(k.id)}
                      className={`${TOUCH_TARGET} shrink-0 rounded-md bg-red-50 dark:bg-red-950 px-3 text-xs font-medium text-red-700 dark:text-red-300`}
                    >
                      폐기
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-col gap-1 text-xs break-all text-fg-subtle">
                  <span>노트북 scope: {scopeLabel(k.allowedNotebookIds)}</span>
                  <span>태그 scope: {scopeLabel(k.allowedTags)}</span>
                  <span>
                    한도: {k.rpm ?? '기본값'}/분 · {k.rpd ?? '기본값'}/일
                  </span>
                  <span>발급일: {new Date(k.createdAt).toLocaleString('ko-KR')}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  )
}
