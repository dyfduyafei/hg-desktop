import { navigate } from '../app/router'
import css from './PlayPage.module.css'

/**
 * 播放页骨架 —— 分层是这次的关键：
 *
 *   .root（整个窗口，黑底）
 *   ├─ .videoLayer   视频画面层（竖屏内容居中，宽度可能小于窗口）
 *   ├─ .dmLayer      弹幕层（贴视频矩形，后续接 measureVbox）
 *   └─ .hud          交互层：inset:0 贴“窗口”四角，不贴视频画面
 *
 * 旧版把 HUD 盒子按视频真实矩形定位，竖屏时左右留白，
 * 导致左下剧名/右下按钮跟着画面缩到窗口中间。新版 HUD 永远相对窗口。
 */
export function PlayPage() {
  return (
    <div className={css.root}>
      {/* 视频层 */}
      <div className={css.videoLayer}>
        <div className={css.vbox}>
          <span className={css.fakeDrama}>视频画面 9:16</span>
        </div>
      </div>

      {/* 弹幕层（暂空，保持独立，不与 HUD 混） */}
      <div className={css.dmLayer} />

      {/* HUD 层：贴窗口 */}
      <div className={css.hud}>
        {/* 顶部：返回 + 频道分组；左侧预留红绿灯安全带 */}
        <div className={css.topScrim} />
        <div className={css.topBar}>
          <button className={css.back} onClick={() => navigate('/discover')}>
            ‹
          </button>
          <div className={css.chans}>
            {['推荐', '真人剧', '漫剧'].map((c, i) => (
              <button key={c} className={`${css.chan} ${i === 0 ? css.chanOn : ''}`}>
                {c}
              </button>
            ))}
          </div>
          <div className={css.topRight}>
            <span className={css.topPill}>搜索</span>
          </div>
        </div>

        {/* 左下：剧名 + 信息（贴窗口左下，在播放控件上方） */}
        <div className={css.hudBottom}>
          <div className={css.dramaTitle}>从修仙回到都市，修为没了第一</div>
          <div className={css.dramaMeta}>第 1 集 · 简介占位，接数据后显示真实描述</div>
        </div>

        {/* 右下：互动按钮列（贴窗口右下，在播放控件上方） */}
        <div className={css.hudSide}>
          {[
            ['赞', '12.4w'],
            ['评', '3281'],
            ['藏', '9.1w'],
            ['集', '选集'],
          ].map(([label, num]) => (
            <button key={label} className={css.sideBtn}>
              <span className={css.sideCircle}>{label}</span>
              <span className={css.sideNum}>{num}</span>
            </button>
          ))}
        </div>

        {/* 底部播放控件：时间挂在进度条上方右端，字号更小 */}
        <div className={css.controls}>
          <div className={css.timeRow}>
            <span>00:12 / 01:36</span>
          </div>
          <div className={css.progress}>
            <div className={css.progressFill} />
            <div className={css.progressKnob} />
          </div>
        </div>
      </div>
    </div>
  )
}
