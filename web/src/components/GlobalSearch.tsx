import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, img, type HotBoard, type HotSearch } from '../api'
import { navigate } from '../app/router'
import './GlobalSearch.css'

const HIST_KEY = 'hongguo.search.history'
const MAX_HIST = 4

function loadHist(): string[] {
  try {
    const raw = localStorage.getItem(HIST_KEY)
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(arr)) return []
    return arr.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, MAX_HIST)
  } catch {
    return []
  }
}

function saveHist(list: string[]) {
  try {
    localStorage.setItem(HIST_KEY, JSON.stringify(list))
  } catch {
    /* 存不下就算了 */
  }
}

/** 三个榜固定显示：热搜榜、热点话题榜、预约榜；上游按名字含关键词的 board 对上号 */
type BoardKey = 'hot' | 'topic' | 'reserve'

const BOARD_TABS: { key: BoardKey; label: string; match: string }[] = [
  { key: 'hot', label: '热搜榜', match: '热搜' },
  { key: 'topic', label: '热点话题榜', match: '话题' },
  { key: 'reserve', label: '预约榜', match: '预约' },
]

/** 角标底色：上游给的是色值列表（浅色在前、深色在后），取第一个；没给就按文案兜底 */
function tagColor(raw: string | undefined, tag: string): string {
  const first = (raw || '').split(',')[0]?.trim()
  if (first && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(first)) return first
  if (tag === '预告') return '#D7A461'
  if (tag === '新剧') return '#00AE83'
  return 'rgba(0,0,0,.55)'
}

/** 骨架屏：猜你想搜的小胶囊占位，尺寸跟真胶囊一致，数据回来时高度不跳 */
function SkChips({ n }: { n: number }) {
  return (
    <span className="gsSkWrap" aria-hidden="true">
      {Array.from({ length: n }).map((_, i) => (
        <span className="gsSk gsSkChip" key={i} style={{ width: [150, 60, 120][i % 3] }} />
      ))}
    </span>
  )
}

/** 骨架屏：榜单行占位，网格与 .gsRow 完全一致 */
function SkRows({ n }: { n: number }) {
  return (
    <div className="gsList gsSkList" aria-hidden="true">
      {Array.from({ length: n }).map((_, i) => (
        <div className="gsSkRow" key={i}>
          <span className="gsSk" style={{ width: 9, height: 11, margin: '0 auto' }} />
          <span className="gsSk gsSkCover" />
          <span className="gsSkLines">
            <span className="gsSk gsSkBar" style={{ width: `${70 - (i % 3) * 9}%` }} />
            <span className="gsSk gsSkBar" style={{ width: `${42 - (i % 2) * 8}%`, height: 9 }} />
          </span>
          <span className="gsSk" style={{ width: 34, height: 11 }} />
        </div>
      ))}
    </div>
  )
}

/**
 * 顶栏全局搜索：点一下就地展开（逻辑照搬旧工程 search.tsx）
 * - 搜索历史（可单条删、可清空，存本机）
 * - 猜你想搜（可换一批）
 * - 热搜榜 / 热点话题榜 / 预约榜 三 tab；话题只列话题，其余列封面+剧名+热度
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  const [kw, setKw] = useState('')
  const [hist, setHist] = useState<string[]>(loadHist)
  const [hot, setHot] = useState<HotSearch | null>(null)
  const [hotErr, setHotErr] = useState('')
  const [hotBusy, setHotBusy] = useState(false)
  const [hotVer, setHotVer] = useState(0)
  const [tab, setTab] = useState<BoardKey>('hot')
  const [cues, setCues] = useState<{ text: string; keyword?: string }[]>([])
  const [cueSeed, setCueSeed] = useState(0)
  const [spinCue, setSpinCue] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const loadHot = useCallback(async () => {
    setHotBusy(true)
    try {
      const r = await api.searchHot()
      setHot(r)
      setHotErr('')
      setHotVer((v) => v + 1)
    } catch (e) {
      setHotErr(String(e))
    } finally {
      setHotBusy(false)
    }
  }, [])

  // 第一次展开才拉榜单，之后靠缓存（内核也有 5 分钟缓存）
  useEffect(() => {
    if (open && !hot) void loadHot()
  }, [open, hot, loadHot])

  // 点空白 / ESC 收起
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // ⌘K / Ctrl+K 聚焦搜索
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
        window.setTimeout(() => inputRef.current?.focus(), 20)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 输入联想：停顿一下再问上游，删空就回到历史/榜单
  useEffect(() => {
    const q = kw.trim()
    if (!open || !q) {
      setCues([])
      return
    }
    const t = window.setTimeout(() => {
      void api
        .suggest(q)
        .then((r) => setCues((r.items || []).slice(0, 8)))
        .catch(() => setCues([]))
    }, 220)
    return () => window.clearTimeout(t)
  }, [kw, open])

  const pushHist = (text: string) => {
    const t = text.trim()
    if (!t) return
    setHist((prev) => {
      const next = [t, ...prev.filter((x) => x !== t)].slice(0, MAX_HIST)
      saveHist(next)
      return next
    })
  }

  const submit = (text?: string) => {
    const t = (text ?? kw).trim()
    if (!t) return
    pushHist(t)
    setKw(t)
    setOpen(false)
    navigate(`/search?q=${encodeURIComponent(t)}`)
  }

  const delHist = (text: string) => {
    setHist((prev) => {
      const next = prev.filter((x) => x !== text)
      saveHist(next)
      return next
    })
  }

  const clearHist = () => {
    setHist([])
    saveHist([])
  }

  const cuePool = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const it of hot?.guesses || []) {
      if (it.title && !seen.has(it.title)) {
        seen.add(it.title)
        out.push(it.title)
      }
    }
    for (const b of hot?.boards || []) {
      for (const it of b.items || []) {
        if (it.title && !seen.has(it.title)) {
          seen.add(it.title)
          out.push(it.title)
        }
      }
    }
    return out
  }, [hot])

  // 一次轮换 3 条：两列排下来就是「2 + 1」
  const cueList = useMemo(() => {
    if (cuePool.length <= 3) return cuePool
    const start = (cueSeed * 3) % cuePool.length
    return [0, 1, 2].map((i) => cuePool[(start + i) % cuePool.length])
  }, [cuePool, cueSeed])

  const boards = hot?.boards || []
  const visibleTabs = BOARD_TABS.filter(
    (t) => t.key === 'hot' || boards.some((b: HotBoard) => b.name.includes(t.match)),
  )
  const activeTab = visibleTabs.some((t) => t.key === tab) ? tab : 'hot'
  const board = boards.find((b: HotBoard) =>
    b.name.includes(BOARD_TABS.find((t) => t.key === activeTab)?.match || ''),
  )
  const isTopic = activeTab === 'topic'
  const isReserve = activeTab === 'reserve'

  return (
    <div className={open ? 'gsWrap on' : 'gsWrap'} ref={boxRef}>
      <div
        className="gsField"
        onMouseDown={() => {
          // 焦点还在框里时再点不会触发 focus，这里兜住「点一下就展开」
          if (!open) setOpen(true)
        }}
      >
        <svg
          className="gsLead"
          viewBox="0 0 24 24"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="6.3" />
          <path d="m16 16 4.4 4.4" />
        </svg>
        <input
          ref={inputRef}
          className="gsInput"
          value={kw}
          spellCheck={false}
          placeholder="搜剧名、演员、话题…"
          onFocus={() => setOpen(true)}
          onChange={(e) => setKw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
        />
        {kw ? (
          <button
            className="gsClear"
            aria-label="清空"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => {
              setKw('')
              setCues([])
              inputRef.current?.focus()
            }}
          >
            ×
          </button>
        ) : null}
        <button className="gsGo" onMouseDown={(e) => e.stopPropagation()} onClick={() => submit()}>
          搜索
        </button>
      </div>

      {open && (
        <div className="gsPanel">
          {cues.length > 0 ? (
            <div className="gsCueList">
              {cues.map((c) => (
                <button className="gsCue" key={c.text} onClick={() => submit(c.text)}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <circle cx="11" cy="11" r="6.3" />
                    <path d="m16 16 4.2 4.2" />
                  </svg>
                  <span>{c.text}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <section className="gsSec">
                <div className="gsSecHead">
                  <span>搜索历史</span>
                  {hist.length > 0 && (
                    <button className="gsSecAct" onClick={clearHist} aria-label="清空搜索历史" title="清空搜索历史">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4.8 7.6h14.4" />
                        <path d="M9.8 7.6V5.7c0-.6.5-1.1 1.1-1.1h2.2c.6 0 1.1.5 1.1 1.1v1.9" />
                        <path d="M7.1 7.6l.62 11.1c.04.9.8 1.6 1.7 1.6h5.16c.9 0 1.66-.7 1.7-1.6l.62-11.1" />
                      </svg>
                    </button>
                  )}
                </div>
                {hist.length > 0 ? (
                  <div className="gsChips gsHistGrid">
                    {hist.map((t) => (
                      <span className="gsChipWrap" key={t}>
                        <button className="gsChip" onClick={() => submit(t)}>
                          {t}
                        </button>
                        <button className="gsChipX" aria-label="删除这条历史" onClick={() => delHist(t)}>
                          <svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
                            <path d="M1.5 1.5 8.5 8.5M8.5 1.5 1.5 8.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                          </svg>
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="gsEmpty">还没有搜索记录</div>
                )}
              </section>

              <section className="gsSec">
                <div className="gsSecHead">
                  <span>猜你想搜</span>
                  <button
                    className={spinCue ? 'gsSecAct spin' : 'gsSecAct'}
                    onClick={() => {
                      // 只在本机池子里轮换，不重新拉榜单
                      setCueSeed((n) => n + 1)
                      setSpinCue(true)
                      window.setTimeout(() => setSpinCue(false), 420)
                    }}
                    aria-label="换一批"
                    title="换一批"
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
                      <path d="M20 4.6V9h-4.4" />
                    </svg>
                  </button>
                </div>
                <div className={hot ? 'gsChips gsCueGrid gsIn' : 'gsChips gsCueGrid'}>
                  {cueList.map((g) => (
                    <button className="gsChip" key={g} onClick={() => submit(g)}>
                      {g}
                    </button>
                  ))}
                  {!hot && !hotErr && <SkChips n={3} />}
                  {hotErr && <div className="gsEmpty">猜你想搜没拉到：{hotErr}</div>}
                </div>
              </section>

              <section className="gsSec isBoard">
                <div className="gsTabs">
                  {visibleTabs.map((t) => (
                    <button
                      key={t.key}
                      data-k={t.key}
                      className={activeTab === t.key ? 'gsTab on' : 'gsTab'}
                      onClick={() => setTab(t.key)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {!hot && !hotErr ? (
                  <SkRows n={6} />
                ) : isTopic ? (
                  <div className="gsList gsIn" key={hotVer}>
                    {(board?.topics || []).map((t, i) => (
                      <button className="gsTopic" key={t.id || t.title} onClick={() => submit(t.query || t.title)}>
                        <span className={i < 3 ? `gsRank top r${i + 1}` : 'gsRank'}>{i + 1}</span>
                        <span className="gsTopicText">{t.title}</span>
                        {t.heat ? <span className="gsHeat">{t.heat}</span> : null}
                      </button>
                    ))}
                    {!board?.topics?.length && <div className="gsEmpty">话题榜暂时没数据</div>}
                  </div>
                ) : (
                  <div className="gsCardGrid gsIn" key={hotVer}>
                    {(board?.items || []).map((it, i) => {
                      const scoreRaw = it.search_score || it.heat || ''
                      const scoreCut = scoreRaw.indexOf('·')
                      const scoreMain = scoreCut < 0 ? scoreRaw : scoreRaw.slice(0, scoreCut)
                      const season = scoreCut < 0 ? '' : scoreRaw.slice(scoreCut + 1)
                      const meta = isReserve
                        ? (it.sub_info || [])[0] || '待上线'
                        : [it.episode_count ? `全${it.episode_count}集` : '', season].filter(Boolean).join(' · ')
                      const foot = isReserve ? it.expect || '' : scoreMain
                      return (
                        <button
                          className="gsCard"
                          key={it.series_id || i}
                          onClick={() => {
                            setOpen(false)
                            if (it.series_id) navigate(`/series/${it.series_id}`)
                          }}
                        >
                          <span className="gsCardPic">
                            {it.cover_url ? <img src={img(it.cover_url)} alt="" loading="lazy" /> : null}
                            <span className={i < 3 ? `gsNo r${i + 1}` : 'gsNo'}>{it.position || i + 1}</span>
                            {it.tag ? (
                              <span className="gsTag gsCardTag" style={{ background: tagColor(it.tag_color, it.tag) }}>
                                {it.tag}
                              </span>
                            ) : null}
                            {foot ? (
                              <span className="gsCardHeat">
                                {isReserve ? (
                                  <svg viewBox="0 0 16 16" width="9" height="9" aria-hidden="true">
                                    <rect x="1.1" y="3.6" width="13.8" height="11.4" rx="3.4" fill="currentColor" />
                                    <path d="M5.1 1.3v2.9M10.9 1.3v2.9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                                    <path d="M4.6 9.2l2.15 2.05 4.35-4.25" fill="none" stroke="#17171d" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
                                  </svg>
                                ) : (
                                  <svg viewBox="3.3 1.1 9.7 12.2" width="8.5" height="10.6" aria-hidden="true">
                                    <path d="M8.5 1.6c2.5 2.3 3.4 4.1 3.4 6.1a3.6 3.6 0 1 1-7.2 0c0-1 .3-1.9.9-2.8.1 1 .5 1.6 1 1.9-.3-2 .3-3.4 1.9-5.2Z" fill="currentColor" />
                                  </svg>
                                )}
                                {foot}
                              </span>
                            ) : null}
                          </span>
                          <span className="gsCardTitle">{it.title}</span>
                          {meta ? <span className="gsCardMeta">{meta}</span> : null}
                        </button>
                      )
                    })}
                    {!board?.items?.length && <div className="gsEmpty">这个榜暂时没数据</div>}
                  </div>
                )}
                {hotBusy && <div className="gsEmpty">榜单刷新中…</div>}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  )
}
