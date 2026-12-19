import { create } from 'zustand'

/**
 * 导航刷新信号。
 * 页面常驻不卸载，所以“点当前导航”不能靠路由变化刷新；
 * 由 SideNav 在重复点击时 bump 对应分组的 nonce，页面自行订阅重载。
 */
interface NavState {
  nonces: Record<string, number>
  bump: (group: string) => void
}

export const useNavStore = create<NavState>((set) => ({
  nonces: {},
  bump: (group) =>
    set((s) => ({
      nonces: { ...s.nonces, [group]: (s.nonces[group] ?? 0) + 1 },
    })),
}))

export function useRefreshNonce(group: string): number {
  return useNavStore((s) => s.nonces[group] ?? 0)
}
