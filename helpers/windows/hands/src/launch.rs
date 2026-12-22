// `open <target>`: opens an app, link or file the way Start-Process does, without starting PowerShell (the sidecar's
// winOpen used to pay for a PowerShell start-up, about half a second, on every "open Discord"). A link, a path or a
// name Windows knows (PATH, App Paths) opens straight away; any other name is looked up in a list of Start menu and
// desktop shortcuts and per-user install folders, built in the background when the helper starts and refreshed when
// it's old or a name isn't in it. Only exact names (logic::exact_app): anything else answers "not found" and the
// sidecar falls back to WIN_OPEN's fuller search (Store apps, near names), so this never opens a different app.
// SEE_MASK_FLAG_NO_UI: a name that isn't there fails quietly instead of popping up Windows' own error box.

use crate::logic::{bare_name, exact_app};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::{GUID, PCWSTR};
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
use windows::Win32::UI::Shell::{
    FOLDERID_CommonStartMenu, FOLDERID_Desktop, FOLDERID_LocalAppData, FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86, FOLDERID_PublicDesktop,
    FOLDERID_StartMenu, FOLDERID_UserProgramFiles, SHGetKnownFolderPath, ShellExecuteExW, KF_FLAG_DEFAULT, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC,
    SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// (name, what to open): shortcuts by their file name, install folders by the folder's name.
type Index = Vec<(String, PathBuf)>;
static INDEX: Mutex<Option<(Instant, Index)>> = Mutex::new(None);
const FRESH: Duration = Duration::from_secs(600);
// A miss rebuilds the list (an app installed a minute ago), but not more often than this.
const RECHECK: Duration = Duration::from_secs(5);
const MAX_SHORTCUTS: usize = 5000;

fn known(id: &GUID) -> Option<PathBuf> {
    let p = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok()?;
    let s = unsafe { p.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(p.0 as *const _)) };
    s.filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn shortcuts(dir: &Path, depth: usize, out: &mut Index) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() >= MAX_SHORTCUTS {
            return;
        }
        let p = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() && depth < 6 {
            shortcuts(&p, depth + 1, out);
        } else if ft.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")) {
            if let Some(n) = p.file_stem().and_then(|n| n.to_str()) {
                out.push((n.to_string(), p.clone()));
            }
        }
    }
}

/// %LOCALAPPDATA%\<name>, …\Programs\<name>, Program Files\<name>: <name>.exe, current\<name>.exe or launcher.exe.
fn installs(out: &mut Index) {
    for id in [&FOLDERID_UserProgramFiles, &FOLDERID_LocalAppData, &FOLDERID_ProgramFiles, &FOLDERID_ProgramFilesX86] {
        let Some(root) = known(id) else { continue };
        let Ok(rd) = std::fs::read_dir(&root) else { continue };
        for e in rd.flatten() {
            if !e.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let Some(n) = e.file_name().to_str().map(String::from) else { continue };
            let d = e.path();
            if let Some(exe) = [d.join(format!("{n}.exe")), d.join("current").join(format!("{n}.exe")), d.join("launcher.exe")].into_iter().find(|x| x.is_file()) {
                out.push((n, exe));
            }
        }
    }
}

fn build() -> Index {
    let mut out = Index::new();
    for id in [&FOLDERID_StartMenu, &FOLDERID_CommonStartMenu, &FOLDERID_Desktop, &FOLDERID_PublicDesktop] {
        if let Some(d) = known(id) {
            shortcuts(&d, 0, &mut out);
        }
    }
    installs(&mut out);
    out
}

/// Builds the list now (on a thread of its own when the helper starts), so the first "open" finds it ready.
pub fn warm() {
    std::thread::spawn(|| {
        let idx = build();
        *INDEX.lock().unwrap() = Some((Instant::now(), idx));
    });
}

fn find(name: &str) -> Option<PathBuf> {
    let look = |idx: &Index| exact_app(idx.iter().map(|(n, _)| n.as_str()), name).map(|i| idx[i].1.clone());
    let mut g = INDEX.lock().unwrap();
    let age = g.as_ref().map(|(t, _)| t.elapsed());
    if let (Some(a), Some((_, idx))) = (age, g.as_ref()) {
        if a < FRESH {
            if let Some(p) = look(idx) {
                return Some(p);
            }
            if a < RECHECK {
                return None;
            }
        }
    }
    let idx = build();
    let hit = look(&idx);
    *g = Some((Instant::now(), idx));
    hit
}

/// `apps`: the names `open` knows (Start menu and desktop shortcuts, install folders), without uninstallers, so the
/// sidecar can match a misheard name ("Discard") to one that's really installed.
pub fn names() -> Vec<String> {
    let mut g = INDEX.lock().unwrap();
    if g.as_ref().map_or(true, |(t, _)| t.elapsed() >= FRESH) {
        *g = Some((Instant::now(), build()));
    }
    let mut out: Vec<String> = vec![];
    for (n, _) in g.as_ref().map(|(_, idx)| idx.as_slice()).unwrap_or(&[]) {
        let low = n.to_lowercase();
        if low.contains("uninstall") || out.iter().any(|o| o.eq_ignore_ascii_case(n)) {
            continue;
        }
        out.push(n.clone());
        if out.len() >= 1500 {
            break;
        }
    }
    out
}

/// ShellExecuteEx on a thread of its own with a single-threaded apartment, as the shell wants (this helper's own
/// thread is multi-threaded for UI Automation). Err carries Windows' message.
fn shell_open(file: &str) -> Result<(), String> {
    guarded_open(file, || false).unwrap_or_else(|| Err("open cancelled".into()))
}

// Starting the COM thread can take time. Recheck Stop and physical input on that
// thread immediately before the OS call. None means no dispatch was attempted.
fn guarded_open(file: &str, blocked: fn() -> bool) -> Option<Result<(), String>> {
    let file = file.to_string();
    std::thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let w: Vec<u16> = file.encode_utf16().chain(Some(0)).collect();
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC,
            lpFile: PCWSTR(w.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        let r = (!blocked()).then(|| ShellExecuteExW(&mut info).map_err(|e| e.message().to_string()));
        CoUninitialize();
        r
    })
    .join()
    .unwrap_or_else(|_| Some(Err("open failed".into())))
}

/// { ok, how: "direct" | "shortcut" } or { ok: false, missing: true } (the sidecar then asks WIN_OPEN).
pub fn open(target: &str) -> serde_json::Value {
    use serde_json::json;
    let t = target.trim();
    if t.is_empty() {
        return json!({ "ok": false, "error": "nothing to open" });
    }
    let direct = shell_open(t);
    if direct.is_ok() {
        return json!({ "ok": true, "how": "direct" });
    }
    if !bare_name(t) {
        return json!({ "ok": false, "missing": true, "error": direct.unwrap_err() });
    }
    match find(t) {
        Some(p) => match shell_open(&p.to_string_lossy()) {
            Ok(()) => json!({ "ok": true, "how": "shortcut", "name": p.file_stem().map(|n| n.to_string_lossy().to_string()) }),
            Err(e) => json!({ "ok": false, "missing": true, "error": e }),
        },
        None => json!({ "ok": false, "missing": true, "error": format!("no shortcut named {t}") }),
    }
}

/// The local lane accepts only these fixed targets. Never search PATH, Start links or near names.
pub fn open_known(target: &str) -> serde_json::Value {
    use crate::{act, logic, win, CANCEL};
    use serde_json::json;
    let blocked = || CANCEL.load(std::sync::atomic::Ordering::SeqCst) || act::input_held();
    let refuse = || json!({ "ok": false, "refused": true });
    let file = match target {
        "ms-settings:display" => target,
        "Calculator" => {
            let Some(root) = known(&FOLDERID_ProgramFiles) else { return refuse() };
            let mut matches = win::windows_and_minimised().into_iter().map(|(w, _)| w).filter(|w| {
                w.exe.eq_ignore_ascii_case("CalculatorApp") || w.exe.eq_ignore_ascii_case("Calculator")
            });
            if let Some(w) = matches.next() {
                if matches.next().is_some() || logic::hands_off(&w.exe).is_some() {
                    return refuse();
                }
                let Some(path) = win::exe_path(w.pid) else { return refuse() };
                let id = format!("window:{}", w.id);
                let current = win::resolve(&id).or_else(|| win::minimised(&id));
                if !logic::calculator_path(&path, &root.to_string_lossy()) || !current.is_some_and(|v| v.pid == w.pid) || blocked() {
                    return refuse();
                }
                let h = win::hwnd(w.id);
                let front = (win::front_hwnd() == h || win::try_front(h, blocked)) && win::front_pid() == Some(w.pid);
                return json!({ "ok": front, "front": front });
            }
            r"shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"
        }
        _ => return refuse(),
    };
    if blocked() {
        return refuse();
    }
    match guarded_open(file, blocked) {
        Some(result) => json!({ "ok": result.is_ok() }),
        None => refuse(),
    }
}

#[test]
fn stopped_before_shell_dispatch() {
    assert!(guarded_open("", || true).is_none());
}
