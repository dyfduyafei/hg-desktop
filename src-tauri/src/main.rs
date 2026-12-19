// HG Desktop 重做版 · Tauri 外壳
// 第一阶段：仅窗口。
// Go 内核（登录/签名/解密/下载）在第二阶段以 sidecar 方式接回。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{LogicalPosition, Manager};
use tauri_plugin_updater::UpdaterExt;

/// 拖动起点：(窗口左上角 x, y, 光标 x, y)，全部为逻辑点。
///
/// 为什么不用系统原生拖拽：Tauri 的 `data-tauri-drag-region` 走异步 IPC 调
/// `performWindowDragWithEvent`，命令到达时 mouseDown 已派发完，AppKit 报
/// "Window move completed without beginning" 直接拒绝；tao 的
/// `movableByWindowBackground` 又会把整窗都变成拖动区，抢掉内容区交互。
///
/// 所以自己拖：按下时记住窗口位置和光标位置，移动时用**系统光标位置**
/// （NSEvent.mouseLocation，单位为点）算位移再 set_position。
/// 不用 webview 的 screenX —— 窗口一动它就跟着变，会自激跑飞。
#[derive(Default)]
struct DragState(Mutex<Option<(f64, f64, f64, f64)>>);

#[cfg(target_os = "macos")]
fn mouse_location() -> (f64, f64) {
    let p: objc2_foundation::NSPoint =
        unsafe { objc2::msg_send![objc2::class!(NSEvent), mouseLocation] };
    (p.x, p.y)
}

#[cfg(not(target_os = "macos"))]
fn mouse_location() -> (f64, f64) {
    (0.0, 0.0)
}

#[tauri::command]
fn drag_begin(window: tauri::Window, state: tauri::State<'_, DragState>) -> Result<(), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let (mx, my) = mouse_location();
    let (x0, y0) = (pos.x as f64 / scale, pos.y as f64 / scale);
    *state.0.lock().unwrap() = Some((x0, y0, mx, my));
    eprintln!("[hg] drag_begin win=({:.0},{:.0}) mouse=({:.0},{:.0})", x0, y0, mx, my);
    Ok(())
}

#[tauri::command]
fn drag_move(window: tauri::Window, state: tauri::State<'_, DragState>) -> Result<(), String> {
    let base = *state.0.lock().unwrap();
    let Some((x0, y0, mx0, my0)) = base else {
        return Ok(());
    };
    let (mx, my) = mouse_location();
    // NSEvent 是左下原点，窗口位置是左上原点，纵向取反
    window
        .set_position(LogicalPosition::new(x0 + (mx - mx0), y0 - (my - my0)))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn drag_end(state: tauri::State<'_, DragState>) {
    *state.0.lock().unwrap() = None;
}

/// 内核 sidecar：负责登录态、签名、列表/详情接口和媒体解密。
/// 启动后它会在 stdout 打一行 `HONGGUO_CORE_READY http://127.0.0.1:PORT`，
/// 我们把它记下来给前端用（前端所有请求都打到这个地址）。
#[derive(Default)]
struct CoreState(Mutex<Option<String>>);

fn sidecar_path() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join("hongguo-core-aarch64-apple-darwin");
    let candidates = [
        exe_dir.join("hongguo-core"),
        exe_dir.join("hongguo-core-aarch64-apple-darwin"),
        dev,
    ];
    candidates.into_iter().find(|p| p.exists())
}

fn spawn_core() -> Option<(Child, String)> {
    let bin = sidecar_path()?;
    let mut child = Command::new(&bin)
        .arg("-port")
        .arg("0")
        .arg("-ffmpeg")
        .arg("/opt/homebrew/bin/ffmpeg")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let mut url = None;
    for line in BufReader::new(stdout).lines().take(20).flatten() {
        if let Some(rest) = line.strip_prefix("HONGGUO_CORE_READY ") {
            url = Some(rest.trim().to_string());
            break;
        }
    }
    url.map(|u| (child, u))
}

#[tauri::command]
fn core_url(state: tauri::State<'_, CoreState>) -> Option<String> {
    state.0.lock().unwrap().clone()
}

/// 没显式给地址时用的默认更新源（GitHub Release 里 CI 生成的 latest.json）
const DEFAULT_UPDATE_URL: &str =
    "https://github.com/dyfduyafei/hg-desktop/releases/latest/download/latest.json";

#[derive(serde::Serialize)]
struct UpdateInfo {
    available: bool,
    current: String,
    version: Option<String>,
    notes: Option<String>,
}

/// 下载进度：已下字节、总字节、是否装完
#[derive(Default)]
struct UpdateState(Mutex<(u64, u64, bool)>);

fn update_endpoint(endpoint: Option<String>) -> Result<url::Url, String> {
    let raw = endpoint
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_UPDATE_URL.to_string());
    url::Url::parse(&raw).map_err(|e| format!("更新地址不合法：{e}"))
}

/// 查一下有没有新版本（只查不装）
#[tauri::command]
async fn update_check(
    app: tauri::AppHandle,
    endpoint: Option<String>,
) -> Result<UpdateInfo, String> {
    let url = update_endpoint(endpoint)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("{e}"))?
        .build()
        .map_err(|e| format!("{e}"))?;
    let current = app.package_info().version.to_string();
    match updater.check().await {
        Ok(Some(u)) => Ok(UpdateInfo {
            available: true,
            current,
            version: Some(u.version.clone()),
            notes: u.body.clone(),
        }),
        Ok(None) => Ok(UpdateInfo {
            available: false,
            current,
            version: None,
            notes: None,
        }),
        Err(e) => Err(format!("{e}")),
    }
}

/// 下载并替换，装完自动重启；进度写进 UpdateState，前端轮询 update_progress
#[tauri::command]
async fn update_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
    endpoint: Option<String>,
) -> Result<(), String> {
    let url = update_endpoint(endpoint)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("{e}"))?
        .build()
        .map_err(|e| format!("{e}"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("{e}"))?
        .ok_or_else(|| "已经是最新版本".to_string())?;

    let prog = &state.0;
    // 每次安装前归零，避免上次失败/重试留下的字节数和 installed 标记污染进度
    if let Ok(mut g) = prog.lock() {
        *g = (0, 0, false);
    }
    update
        .download_and_install(
            |chunk, total| {
                if let Ok(mut g) = prog.lock() {
                    g.0 += chunk as u64;
                    g.1 = total.unwrap_or(0) as u64;
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("{e}"))?;

    if let Ok(mut g) = prog.lock() {
        g.2 = true;
    }
    app.restart();
}

/// 进度查询：(已下, 总大小, 是否装完)
#[tauri::command]
fn update_progress(state: tauri::State<'_, UpdateState>) -> (u64, u64, bool) {
    *state.0.lock().unwrap()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(UpdateState::default())
        .manage(DragState::default())
        .manage(CoreState::default())
        .setup(|app| {
            let _ = app.get_webview_window("main");
            // 内核启动会读登录态、探测 ffmpeg，放后台线程，别卡住窗口
            let handle = app.handle().clone();
            std::thread::spawn(move || match spawn_core() {
                Some((child, url)) => {
                    eprintln!("[hg] core ready: {url}");
                    if let Some(state) = handle.try_state::<CoreState>() {
                        *state.0.lock().unwrap() = Some(url);
                    }
                    // 进程交给后台托管：这里只保活，退出时系统一起收掉
                    let mut child = child;
                    let _ = child.wait();
                }
                None => eprintln!("[hg] core 启动失败：找不到 hongguo-core"),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            drag_begin,
            drag_move,
            drag_end,
            core_url,
            update_check,
            update_install,
            update_progress
        ])
        .run(tauri::generate_context!())
        .expect("error while running HG Desktop");
}
