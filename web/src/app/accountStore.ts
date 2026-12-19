import { create } from 'zustand'
import { accountApi, type AccountState, type MineProfile } from '../api'

interface AccountStore {
  ready: boolean
  account: AccountState | null
  profile: MineProfile | null
  loginOpen: boolean
  refresh: () => Promise<void>
  openLogin: () => void
  closeLogin: () => void
  logout: () => Promise<void>
}

/**
 * 账号态：登录成功 / 退出 / 打开弹窗都从这里走，
 * 顶栏和我的页共用一份，避免各自缓存互相打架。
 */
export const useAccount = create<AccountStore>((set, get) => ({
  ready: false,
  account: null,
  profile: null,
  loginOpen: false,

  refresh: async () => {
    try {
      const state = await accountApi.state()
      // 资料接口只看站点会话：account.json 丢了但会话还在时，这里仍能拿到昵称/头像，
      // 所以不以 state.logged_in 为前提，两个来源任一有登录态就算已登录。
      const profile = await accountApi.profile().catch(() => null)
      set({ ready: true, account: state, profile })
    } catch {
      // 内核还没起来：不算未登录，下次再来
      set({ ready: get().ready })
    }
  },

  openLogin: () => set({ loginOpen: true }),
  closeLogin: () => set({ loginOpen: false }),

  logout: async () => {
    await accountApi.logout().catch(() => null)
    set({ account: { logged_in: false }, profile: null })
  },
}))

/** 已登录判定：account.logged_in 为准，profile 可能还没回来 */
export const isLoggedIn = (s: AccountStore) =>
  Boolean(s.account?.logged_in || s.profile?.logged_in)
