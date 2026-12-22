// HG Desktop 重做版 · Tauri 外壳
// 第一阶段：仅窗口。
// Go 内核（登录/签名/解密/下载）在第二阶段以 sidecar 方式接回。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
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

/// 红绿灯目标中心到窗口顶部的逻辑距离，与前端 `--topbar-h: 52px` 的中线一致。
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHT_CENTER_FROM_TOP: f64 = 26.0;

/// 直接按窗口坐标居中红绿灯。
///
/// Tauri/wry 的 `trafficLightPosition.y` 主要影响标题栏容器高度，并不会在所有
/// macOS 版本上直接等价于“按钮中心距顶部的距离”。旧系统标题栏视图层级和按钮
/// 尺寸不同，固定配置会显得偏下；这里把目标点转换到按钮父视图坐标后再设置原点，
/// 不依赖具体系统版本的 titlebar container 高度。
#[cfg(target_os = "macos")]
unsafe fn position_traffic_lights(ns_window: *mut std::ffi::c_void) {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSPoint, NSRect};

    let window = ns_window as *mut AnyObject;
    if window.is_null() {
        return;
    }

    let window_frame: NSRect = objc2::msg_send![window, frame];
    if window_frame.size.height <= 0.0 {
        return;
    }

    // NSWindowButton: Close=0, Miniaturize=1, Zoom=2。
    for button_tag in [0usize, 1, 2] {
        let button: *mut AnyObject =
            objc2::msg_send![window, standardWindowButton: button_tag];
        if button.is_null() {
            continue;
        }

        let superview: *mut AnyObject = objc2::msg_send![button, superview];
        if superview.is_null() {
            continue;
        }

        let button_frame: NSRect = objc2::msg_send![button, frame];
        let window_center = NSPoint::new(
            0.0,
            window_frame.size.height - TRAFFIC_LIGHT_CENTER_FROM_TOP,
        );
        // fromView=nil 表示输入点位于 NSWindow 的基础坐标系（左下原点）。
        let local_center: NSPoint = objc2::msg_send![
            superview,
            convertPoint: window_center,
            fromView: std::ptr::null::<AnyObject>()
        ];

        let mut origin = button_frame.origin;
        origin.y = local_center.y - button_frame.size.height / 2.0;
        let _: () = objc2::msg_send![button, setFrameOrigin: origin];
    }
}

#[cfg(target_os = "macos")]
fn align_traffic_lights(window: &tauri::Window) {
    if let Ok(ptr) = window.ns_window() {
        unsafe { position_traffic_lights(ptr) };
    }
}

#[cfg(target_os = "macos")]
fn align_webview_traffic_lights(window: &tauri::WebviewWindow) {
    if let Ok(ptr) = window.ns_window() {
        unsafe { position_traffic_lights(ptr) };
    }
}

/// 标题栏视图可能在启动、首次布局和窗口尺寸变化后被系统重置，延迟补几次定位。
#[cfg(target_os = "macos")]
fn schedule_traffic_light_alignment(app: tauri::AppHandle, window: tauri::WebviewWindow) {
    let align_once = |app: &tauri::AppHandle, window: &tauri::WebviewWindow| {
        let app = app.clone();
        let window = window.clone();
        let _ = app.run_on_main_thread(move || align_webview_traffic_lights(&window));
    };

    align_once(&app, &window);

    std::thread::spawn(move || {
        for delay_ms in [80u64, 250, 700, 1500] {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            align_once(&app, &window);
        }
    });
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

/// 标题栏双击：对齐 macOS 原生行为。
///
/// 系统设置「桌面与程序坞 → 双击标题栏以」对应全局键
/// `AppleActionOnDoubleClick`：`Minimize` 为最小化，其余/缺省为缩放（zoom）。
/// Tauri 在 macOS 的 maximize/unmaximize 底层走的就是 AppKit `zoom:`，
/// 与点绿灯、双击原生标题栏一致。
#[tauri::command]
fn titlebar_double_click(window: tauri::Window) -> Result<(), String> {
    if double_click_prefers_minimize() {
        window.minimize().map_err(|e| e.to_string())
    } else if window.is_maximized().unwrap_or(false) {
        // macOS 上 maximize/unmaximize 底层走的都是 AppKit zoom:，即原生标题栏缩放。
        window.unmaximize().map_err(|e| e.to_string())
    } else {
        window.maximize().map_err(|e| e.to_string())
    }
}

fn double_click_prefers_minimize() -> bool {
    #[cfg(target_os = "macos")]
    {
        // 低频操作，直接读系统偏好；键不存在（用户未自定义）时默认缩放。
        if let Ok(out) = Command::new("defaults")
            .args(["read", "-g", "AppleActionOnDoubleClick"])
            .output()
        {
            return String::from_utf8_lossy(&out.stdout)
                .trim()
                .eq_ignore_ascii_case("Minimize");
        }
    }
    false
}

/// 内核 sidecar：负责登录态、签名、列表/详情接口和媒体解密。
/// 启动后它会在 stdout 打一行 `HONGGUO_CORE_READY http://127.0.0.1:PORT`，
/// 我们把它记下来给前端用（前端所有请求都打到这个地址）。
#[derive(Default)]
struct CoreState {
    url: Mutex<Option<String>>,
    last_error: Mutex<Option<String>>,
}

fn sidecar_path() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let arch = if cfg!(target_arch = "aarch64") {
        "aarch64-apple-darwin"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64-apple-darwin"
    } else {
        "unknown-apple-darwin"
    };
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(format!("hongguo-core-{arch}"));
    let candidates = [
        exe_dir.join("hongguo-core"),
        exe_dir.join(format!("hongguo-core-{arch}")),
        dev,
    ];
    candidates.into_iter().find(|p| p.exists())
}

fn debug_default_data_dir() -> Option<PathBuf> {
    if !cfg!(debug_assertions) || env::var_os("HG_DATA_DIR").is_some() {
        return None;
    }
    let home = env::var_os("HOME")?;
    Some(
        PathBuf::from(home)
            .join("Library/Application Support")
            .join("HG Desktop Debug"),
    )
}

fn data_dir_candidates() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = env::var_os("HG_DATA_DIR") {
        dirs.push(PathBuf::from(dir));
    }

    if cfg!(debug_assertions) {
        if let Some(dir) = debug_default_data_dir() {
            dirs.push(dir);
        }
        return dirs;
    }

    if let Some(home) = env::var_os("HOME") {
        let support = PathBuf::from(home).join("Library/Application Support");
        dirs.push(support.join("HG Desktop"));
        dirs.push(support.join("HG Desktop Dev"));
    }
    dirs
}

fn core_log_path() -> Option<PathBuf> {
    let dir = data_dir_candidates().into_iter().next()?;
    let log_dir = dir.join("logs");
    fs::create_dir_all(&log_dir).ok()?;
    Some(log_dir.join("core.log"))
}

fn newest_core_log() -> Option<PathBuf> {
    let mut logs: Vec<PathBuf> = data_dir_candidates()
        .into_iter()
        .map(|dir| dir.join("logs/core.log"))
        .filter(|path| path.is_file())
        .collect();
    logs.sort_by_key(|path| {
        fs::metadata(path)
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH)
    });
    logs.pop()
}

fn tail_text(path: &Path, max_chars: usize) -> String {
    // 只从文件尾部读取有限字节，避免内核日志变大后把整个文件读进内存。
    const MAX_TAIL_BYTES: u64 = 512 * 1024;

    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(MAX_TAIL_BYTES);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }

    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return String::new();
    }

    let text = String::from_utf8_lossy(&bytes);
    if text.chars().count() <= max_chars {
        return text.into_owned();
    }
    text.chars()
        .skip(text.chars().count() - max_chars)
        .collect()
}

/// 找到本机可用的 ffmpeg；找不到时返回 None，让 Go 内核自己继续走 PATH 探测。
/// 不能把不存在的 Homebrew 路径硬传给内核：它会跳过自动探测并直接退出。
fn resolve_ffmpeg(exe_dir: &std::path::Path) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(p) = std::env::var_os("HG_FFMPEG") {
        candidates.push(PathBuf::from(p));
    }
    candidates.extend([
        exe_dir.join("ffmpeg"),
        exe_dir.join("../Resources/ffmpeg"),
        PathBuf::from("/opt/homebrew/bin/ffmpeg"),
        PathBuf::from("/usr/local/bin/ffmpeg"),
        PathBuf::from("/usr/bin/ffmpeg"),
    ]);
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            candidates.push(dir.join("ffmpeg"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn spawn_core() -> Result<(Child, String), String> {
    let bin = sidecar_path().ok_or_else(|| "找不到 hongguo-core sidecar".to_string())?;
    let exe_dir = bin.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let mut cmd = Command::new(&bin);
    if let Some(dir) = debug_default_data_dir() {
        fs::create_dir_all(&dir).ok();
        cmd.env("HG_DATA_DIR", dir);
    }
    cmd.arg("-port").arg("0");
    if let Some(ffmpeg) = resolve_ffmpeg(&exe_dir) {
        cmd.arg("-ffmpeg").arg(ffmpeg);
    }

    // Finder 启动的 App 没有终端；把 stderr 直接追加到数据目录，缺 ffmpeg / 端口占用等问题可在设置里复制。
    let log_path = core_log_path();
    let stderr = match &log_path {
        Some(path) => OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map(Stdio::from)
            .unwrap_or(Stdio::null()),
        None => Stdio::null(),
    };

    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(stderr)
        .spawn()
        .map_err(|e| format!("启动 {} 失败: {e}", bin.display()))?;
    let stdout = child.stdout.take().ok_or_else(|| "无法读取内核 stdout".to_string())?;
    let mut url = None;
    for line in BufReader::new(stdout).lines().take(100).flatten() {
        if let Some(rest) = line.strip_prefix("HONGGUO_CORE_READY ") {
            url = Some(rest.trim().to_string());
            break;
        }
    }

    match url {
        Some(url) => Ok((child, url)),
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let log_hint = log_path
                .map(|p| format!("；日志: {}", p.display()))
                .unwrap_or_default();
            Err(format!("内核未输出就绪标记{log_hint}"))
        }
    }
}

#[tauri::command]
fn core_url(state: tauri::State<'_, CoreState>) -> Option<String> {
    state.url.lock().unwrap().clone()
}

#[derive(serde::Serialize)]
struct CoreDiagnostics {
    ready: bool,
    url: Option<String>,
    arch: &'static str,
    exe: String,
    sidecar: Option<String>,
    ffmpeg: Option<String>,
    log_path: Option<String>,
    log_tail: String,
    last_error: Option<String>,
}

#[tauri::command]
fn core_diagnostics(state: tauri::State<'_, CoreState>) -> CoreDiagnostics {
    let sidecar = sidecar_path();
    let ffmpeg = sidecar
        .as_ref()
        .and_then(|p| p.parent())
        .and_then(resolve_ffmpeg);
    let log_path = newest_core_log();
    let log_tail = log_path
        .as_ref()
        .map(|p| tail_text(p, 12_000))
        .unwrap_or_default();
    CoreDiagnostics {
        ready: state.url.lock().unwrap().is_some(),
        url: state.url.lock().unwrap().clone(),
        arch: std::env::consts::ARCH,
        exe: std::env::current_exe()
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        sidecar: sidecar.map(|p| p.display().to_string()),
        ffmpeg: ffmpeg.map(|p| p.display().to_string()),
        log_path: log_path.map(|p| p.display().to_string()),
        log_tail,
        last_error: state.last_error.lock().unwrap().clone(),
    }
}

#[derive(serde::Serialize)]
struct BuildInfo {
    debug: bool,
    profile: &'static str,
    data_dir: String,
}

#[tauri::command]
fn build_info() -> BuildInfo {
    BuildInfo {
        debug: cfg!(debug_assertions),
        profile: if cfg!(debug_assertions) { "debug" } else { "release" },
        data_dir: data_dir_candidates()
            .into_iter()
            .next()
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
    }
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

/// 下载/安装进度：已下字节、总字节、是否装完、当前阶段
#[derive(Default)]
struct UpdateProgressInner {
    done: u64,
    total: u64,
    installed: bool,
    phase: String,
    /// 已下载并通过签名校验、等待用户点击重启安装的更新信息与安装包字节。
    package: Option<(tauri_plugin_updater::Update, Vec<u8>)>,
}

#[derive(Default)]
struct UpdateState(Mutex<UpdateProgressInner>);

#[derive(serde::Serialize)]
struct UpdateProgressDto {
    done: u64,
    total: u64,
    installed: bool,
    phase: String,
}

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
        *g = UpdateProgressInner {
            phase: "downloading".to_string(),
            ..UpdateProgressInner::default()
        };
    }
    update
        .download_and_install(
            |chunk, total| {
                if let Ok(mut g) = prog.lock() {
                    g.done += chunk as u64;
                    g.total = total.unwrap_or(0) as u64;
                    g.phase = "downloading".to_string();
                }
            },
            || {
                if let Ok(mut g) = prog.lock() {
                    g.phase = "installing".to_string();
                }
            },
        )
        .await
        .map_err(|e| format!("{e}"))?;

    if let Ok(mut g) = prog.lock() {
        g.installed = true;
        g.phase = "restarting".to_string();
    }
    app.restart();
}

/// 仅下载并校验更新包，不替换应用、不重启；完成后由前端显示「重启更新」。
#[tauri::command]
async fn update_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
    endpoint: Option<String>,
) -> Result<String, String> {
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
    if let Ok(mut g) = prog.lock() {
        *g = UpdateProgressInner {
            phase: "downloading".to_string(),
            ..UpdateProgressInner::default()
        };
    }

    let bytes = update
        .download(
            |chunk, total| {
                if let Ok(mut g) = prog.lock() {
                    g.done += chunk as u64;
                    g.total = total.unwrap_or(0) as u64;
                    g.phase = "downloading".to_string();
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("{e}"))?;

    let version = update.version.clone();
    if let Ok(mut g) = prog.lock() {
        g.done = bytes.len() as u64;
        if g.total == 0 {
            g.total = bytes.len() as u64;
        }
        g.phase = "downloaded".to_string();
        g.package = Some((update, bytes));
    }
    Ok(version)
}

/// 安装 update_download 已缓存的更新包，然后重启。
#[tauri::command]
async fn update_install_downloaded(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
) -> Result<(), String> {
    let (update, bytes) = {
        let g = state.0.lock().map_err(|e| format!("{e}"))?;
        let package = g
            .package
            .as_ref()
            .ok_or_else(|| "更新包尚未下载完成".to_string())?;
        package.clone()
    };

    if let Ok(mut g) = state.0.lock() {
        g.phase = "installing".to_string();
    }

    update.install(&bytes).map_err(|e| format!("{e}"))?;

    if let Ok(mut g) = state.0.lock() {
        g.package = None;
        g.installed = true;
        g.phase = "restarting".to_string();
    }
    app.restart();
}

/// 进度查询：已下字节、总大小、是否装完、当前阶段
#[tauri::command]
fn update_progress(state: tauri::State<'_, UpdateState>) -> UpdateProgressDto {
    let p = state.0.lock().unwrap();
    UpdateProgressDto {
        done: p.done,
        total: p.total,
        installed: p.installed,
        phase: p.phase.clone(),
    }
}

/// 摸鱼模式：整窗透明度（0 = 完全隐身，鼠标仍能命中窗口，移上去再显形）。
#[tauri::command]
fn set_window_alpha(app: tauri::AppHandle, alpha: f64) -> Result<(), String> {
    let a = alpha.clamp(0.0, 1.0);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        #[cfg(target_os = "macos")]
        unsafe {
            if let Some(win) = handle.get_webview_window("main") {
                if let Ok(ptr) = win.ns_window() {
                    let ns = ptr as *mut objc2::runtime::AnyObject;
                    if !ns.is_null() {
                        let _: () = objc2::msg_send![ns, setAlphaValue: a];
                    }
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (&handle, a);
        }
    })
    .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(UpdateState::default())
        .manage(DragState::default())
        .manage(CoreState::default())
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::WindowEvent::Resized(_)) {
                let app = window.app_handle().clone();
                let window = window.clone();
                let _ = app.run_on_main_thread(move || align_traffic_lights(&window));
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(main_window) = app.get_webview_window("main") {
                #[cfg(debug_assertions)]
                let _ = main_window.set_title("HG Desktop Debug");
                schedule_traffic_light_alignment(app.handle().clone(), main_window);
            }

            // 内核启动会读登录态、探测 ffmpeg，放后台线程，别卡住窗口
            let handle = app.handle().clone();
            std::thread::spawn(move || match spawn_core() {
                Ok((child, url)) => {
                    eprintln!("[hg] core ready: {url}");
                    if let Some(state) = handle.try_state::<CoreState>() {
                        *state.url.lock().unwrap() = Some(url);
                        *state.last_error.lock().unwrap() = None;
                    }
                    // 进程交给后台托管：这里只保活，退出时系统一起收掉
                    let mut child = child;
                    let _ = child.wait();
                }
                Err(err) => {
                    eprintln!("[hg] core 启动失败：{err}");
                    if let Some(state) = handle.try_state::<CoreState>() {
                        *state.last_error.lock().unwrap() = Some(err);
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            drag_begin,
            drag_move,
            drag_end,
            titlebar_double_click,
            set_window_alpha,
            core_url,
            core_diagnostics,
            build_info,
            update_check,
            update_install,
            update_download,
            update_install_downloaded,
            update_progress
        ])
        .run(tauri::generate_context!())
        .expect("error while running HG Desktop");
}
