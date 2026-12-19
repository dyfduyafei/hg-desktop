import { PosterCard } from '../components/PosterCard'
import { useRefreshNonce } from '../app/navStore'
import css from './pages.module.css'

interface CatalogPageProps {
  /** 缓存分组，用于订阅“点当前导航”的刷新信号 */
  group: string
  title: string
  desc?: string
  chips?: string[]
}

const FAKE_TITLES = [
  '重生之都市修仙', '回到古代当王爷', '总裁的隐婚新娘', '逆袭人生',
  '赘婿出山', '千金归来', '战神归来', '甜妻入怀',
  '神医弃女', '王牌特工', '豪门恩怨', '少年歌行',
]

/** 通用目录页骨架：标题 + 筛选行 + 海报网格。接数据时替换 FAKE 列表。 */
export function CatalogPage({ group, title, desc, chips }: CatalogPageProps) {
  // 页面常驻不卸载；重复点击当前导航时 nonce 变化，接接口后在这里重新拉取。
  const refreshNonce = useRefreshNonce(group)

  return (
    <div className={css.page} data-refresh={refreshNonce}>
      <div className={`${css.scroll} scroll-area`}>
        <div className={css.head}>
          <h1 className={css.title}>{title}</h1>
          {desc && <p className={css.desc}>{desc}</p>}
        </div>

        {chips && chips.length > 0 && (
          <div className={css.chips}>
            {chips.map((c, i) => (
              <button key={c} className={`${css.chip} ${i === 0 ? css.chipOn : ''}`}>
                {c}
              </button>
            ))}
          </div>
        )}

        <div className={css.grid}>
          {FAKE_TITLES.map((t, i) => (
            <PosterCard
              key={t}
              title={t}
              subtitle={`第 ${20 + i} 集 · 骨架占位`}
              badge={i < 3 ? '新剧' : undefined}
              hue={(i * 31 + 340) % 360}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
