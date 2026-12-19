// HG Desktop 重做版 · Tauri 外壳
// 第一阶段：仅窗口。红绿灯位置交给系统默认（tauri.conf.json 不写死坐标），
// 前端用独立的侧栏安全带承接，不再让内容与红绿灯互相侵占。
// Go 内核（登录/签名/解密/下载）在第二阶段以 sidecar 方式接回。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running HG Desktop");
}
