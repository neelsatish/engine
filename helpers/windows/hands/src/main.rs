// Hands helper for Engine on Windows, the twin of hands/main.swift: lets the agent see one window or app, read its
// controls and work them. Same commands, same JSON: one command per run, one JSON object on stdout, live progress as
// "@"-prefixed JSON lines on stderr.
//
//   engine-hands windows                      visible windows, front to back
//   engine-hands front                        the app, window title and (for a browser) address in front
//   engine-hands capture <out.jpg> front|app:<name>|window:<id>|screen [max] [thumb thumbMax]
//   engine-hands locate front|app:<name>|window:<id>|screen
//   engine-hands select <out.png>             drag to choose an area (Esc cancels)
//   engine-hands ui front|app:<name>|window:<id> [controls]
//   engine-hands locate-control <target> <id>
//   engine-hands find-text <target> <text> [scroll]
//   engine-hands ocr-find <target> <text> [all]
//   engine-hands refine '[[x,y,w,h],…]' [window:<id>]
//   engine-hands open <target>                an app (by name), link or file, without PowerShell (launch.rs)
//   engine-hands raise window:<id>|app:<name> [tab <title>]  brings that window (and that browser tab) to the front
//   engine-hands windows all                  the same list, then the windows minimised to the taskbar (min: true)
//   engine-hands tabs                         every open browser window's tabs
//   engine-hands mic                          the other apps recording from a microphone right now
//   engine-hands idle                         ms since the keyboard or mouse was last used
//   engine-hands media [play|pause|next|previous]  what is playing; or that command, sent to the right app
//   engine-hands under                        what "this" is: the thing under the mouse, and any selected text
//   engine-hands apps                         the app names `open` can start
//   engine-hands act <json>                   {"app":"Notepad","steps":[{"do":"fill","field":"Text editor","text":"hi"}]}
//   engine-hands serve                        stays running: one JSON array of arguments per stdin line, each
//                                             answered by its one JSON line on stdout (no start-up per command)
//                                             (also "cancel", and "frames on <dir>" / "frames off": the screen
//                                             feed, feed.rs; events of its own come as "!" lines on stderr)
//   engine-hands --self-test                  the logic checks (no windows needed)
//   engine-hands --smoke                      a real run against Notepad (CI)
//
// Coordinates are screen points: physical pixels ÷ the scale of the monitor they're on, which is how the overlays
// place things (each overlay's origin is its monitor's position ÷ its scale; see safe_js in src/main.rs). Window ids
// are HWNDs. trusted, guide and screencheck are macOS permissions and answer "unsupported" here.
#![cfg_attr(not(windows), allow(dead_code))]

mod logic;

#[cfg(windows)]
mod act;
#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod escwatch;
#[cfg(windows)]
mod feed;
#[cfg(windows)]
mod launch;
#[cfg(windows)]
mod media;
#[cfg(windows)]
mod mic;
#[cfg(windows)]
mod ocr;
#[cfg(windows)]
mod select;
#[cfg(windows)]
mod uia;
#[cfg(windows)]
mod win;

use serde_json::{json, Value};
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};

/// `serve`: the helper stays running and answers one command per stdin line, so a command costs no process start
/// (and no UI Automation start-up) each time. out() then ends the command, not the process.
static SERVING: AtomicBool = AtomicBool::new(false);

/// What out() unwinds with while serving: the command's answer is already written.
struct Answered;

/// `serve`: the sidecar said stop (a "cancel" line), or Esc was pressed twice. An act run stops before its next
/// step, and stops waiting for the user to let go of the mouse. Cleared when the next command starts.
pub static CANCEL: AtomicBool = AtomicBool::new(false);

pub fn out(v: Value) -> ! {
    #[cfg(windows)]
    act::give_back();
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{v}");
    let _ = o.flush();
    drop(o);
    if SERVING.load(Ordering::SeqCst) {
        std::panic::resume_unwind(Box::new(Answered));
    }
    std::process::exit(0)
}

pub fn fail(msg: &str) -> ! {
    out(json!({ "ok": false, "error": msg }))
}

/// Something that isn't part of a command (Esc twice): one JSON line on stderr, prefixed with "!".
pub fn event(v: Value) {
    let mut e = std::io::stderr().lock();
    let _ = writeln!(e, "!{v}");
    let _ = e.flush();
}

/// Live progress for the overlay while acting: one JSON line per event on stderr, prefixed with "@".
pub fn progress(v: Value) {
    let mut e = std::io::stderr().lock();
    let _ = writeln!(e, "@{v}");
    let _ = e.flush();
}

fn self_test() -> ! {
    let mut bad = 0;
    for (name, ok) in logic::self_test() {
        println!("{} {name}", if ok { "ok" } else { "FAIL" });
        bad += usize::from(!ok);
    }
    std::process::exit(i32::from(bad > 0))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().cloned() else { fail("no command") };
    if cmd == "--self-test" {
        self_test();
    }
    #[cfg(windows)]
    if cmd == "serve" {
        serve();
    }
    #[cfg(windows)]
    windows_main(&cmd, &args);
    #[cfg(not(windows))]
    fail(&format!("{cmd}: this helper only runs on Windows"));
}

/// `serve`: reads one JSON array of arguments per line (["capture","C:\\x.jpg","front","1568"]) and runs it as if
/// it had been given on the command line. Each command answers with exactly one stdout line, as a run of its own
/// would. A real crash (not out()) ends the process, so nothing runs on with a half-changed state; the sidecar
/// starts a new one.
#[cfg(windows)]
fn serve() -> ! {
    use std::io::BufRead;
    SERVING.store(true, Ordering::SeqCst);
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if info.payload().downcast_ref::<Answered>().is_none() {
            default_hook(info);
        }
    }));
    escwatch::start();
    launch::warm();
    // stdin is read on a thread of its own, so a "cancel" line reaches a command that's still running.
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if line.trim() == "cancel" {
                CANCEL.store(true, Ordering::SeqCst);
            } else if line.trim().starts_with("frames") {
                feed::command(&line);
            } else if !line.trim().is_empty() {
                // Cleared here, not by the worker: a "cancel" right behind a command was lost when the worker
                // picked the command up after it (PR 65). One command is sent at a time.
                CANCEL.store(false, Ordering::SeqCst);
                if tx.send(line).is_err() {
                    break;
                }
            }
        }
    });
    for line in rx {
        let args: Vec<String> = match serde_json::from_str(&line) {
            Ok(a) => a,
            Err(_) => {
                let mut o = std::io::stdout().lock();
                let _ = writeln!(o, "{}", json!({ "ok": false, "error": "bad command line" }));
                let _ = o.flush();
                continue;
            }
        };
        let cmd = args.first().cloned().unwrap_or_default();
        if matches!(cmd.as_str(), "" | "serve" | "--smoke" | "--self-test" | "select") {
            // select runs its own window and message loop: it stays a run of its own.
            let mut o = std::io::stdout().lock();
            let _ = writeln!(o, "{}", json!({ "ok": false, "error": format!("{cmd}: not available while serving") }));
            let _ = o.flush();
            continue;
        }
        act::reset();
        win::forget_names();
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| windows_main(&cmd, &args)));
        if let Err(p) = r {
            if p.downcast_ref::<Answered>().is_none() {
                let mut o = std::io::stdout().lock();
                let _ = writeln!(o, "{}", json!({ "ok": false, "error": "The hands helper crashed." }));
                let _ = o.flush();
                std::process::exit(1);
            }
        }
    }
    std::process::exit(0)
}

#[cfg(windows)]
fn windows_main(cmd: &str, args: &[String]) -> ! {
    use logic::{app_matches, whole_match};
    use win::{no_window, resolve, win_info, windows};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let arg = |i: usize| args.get(i).map(String::as_str);
    match cmd {
        "--smoke" => smoke::run(),
        "trusted" | "guide" | "screencheck" => out(json!({ "ok": false, "unsupported": true, "error": "Not needed on Windows." })),
        "windows" => {
            let front = win::front_pid();
            // windows all: the minimised ones too, after the visible ones, marked min.
            let all: Vec<(logic::Win, bool)> = if arg(1) == Some("all") { win::windows_and_minimised() } else { windows().into_iter().map(|w| (w, false)).collect() };
            let list: Vec<Value> = all.iter().take(if arg(1) == Some("all") { 45 } else { 30 }).map(|(w, min)| {
                let mut i = win_info(w);
                if Some(w.pid) == front && !min {
                    i["frontApp"] = true.into();
                }
                if *min {
                    i["min"] = true.into();
                }
                i
            }).collect();
            out(json!({ "ok": true, "windows": list }))
        }
        // The tabs of every open browser window (the minimised ones too): "switch to YouTube" when YouTube is a tab
        // behind another one. Read from the browser's own tab strip; nothing is clicked.
        "tabs" => {
            let mut tabs: Vec<Value> = vec![];
            for (w, min) in win::windows_and_minimised().into_iter().filter(|(w, _)| logic::is_browser(&w.exe)).take(8) {
                for (title, selected, _) in uia::browser_tabs(&w).into_iter().take(60) {
                    let mut t = json!({ "window": w.id, "app": w.app, "tab": title, "selected": selected });
                    if min {
                        t["min"] = true.into();
                    }
                    tabs.push(t);
                }
            }
            out(json!({ "ok": true, "tabs": tabs }))
        }
        // Who else is recording from a microphone right now (mic.rs), and how long the keyboard and mouse have been
        // still: both only read.
        "mic" => match mic::users() {
            Ok(apps) => out(json!({ "ok": true, "apps": apps.iter().map(|(app, exe)| json!({ "app": app, "exe": exe })).collect::<Vec<_>>() })),
            Err(e) => fail(&format!("Couldn't read who is using the microphone: {e}")),
        },
        "idle" => out(json!({ "ok": true, "ms": act::idle_ms() })),
        // What is playing, and play / pause / next / previous sent to it by name (media.rs): never the blind toggle.
        "media" => match media::run(arg(1)) {
            Ok(v) => out(v),
            Err(e) => fail(&format!("Couldn't reach the media controls: {e}")),
        },
        // "This" and "here": the thing under the mouse and the text that's selected, for a request that points
        // instead of naming. Nothing from Engine's own windows, and nothing from the apps the helper never works in.
        "under" => {
            let (x, y) = act::pointer();
            let mut o = json!({ "ok": true, "pointer": [x as i64, y as i64] });
            let quiet = |pid: u32| {
                let (_, exe) = win::proc_names(pid);
                win::is_engine(pid, &exe) || logic::hands_off(&exe).is_some()
            };
            let at = win::window_at(x, y);
            if let Some((role, label, r, pid)) = uia::under_point(x, y, at.as_ref().map_or(0.0, |w| w.r.area())) {
                if !quiet(pid) {
                    o["control"] = json!({ "role": role, "label": label, "bounds": r.ints() });
                    if let Some(w) = at.filter(|w| w.pid == pid) {
                        o["app"] = w.app.into();
                    }
                }
            }
            if let Some((text, pid)) = uia::selected_text(1500) {
                if !quiet(pid) {
                    o["selected"] = text.into();
                }
            }
            out(o)
        }
        "apps" => out(json!({ "ok": true, "apps": launch::names() })),
        // Where the user is right now: the app in front (never Engine), its window's title, and a browser's address.
        "front" => {
            let mut o = json!({ "ok": true });
            let Some(w) = resolve("front") else { out(o) };
            o["app"] = w.app.clone().into();
            o["exe"] = w.exe.clone().into();
            let title = if win::front_pid() == Some(w.pid) { win::front_title() } else { w.title.clone() };
            if !title.is_empty() {
                o["title"] = title.into();
            }
            if logic::is_browser(&w.exe) {
                if let Some(u) = uia::browser_address(&w) {
                    o["url"] = u.into();
                }
            }
            out(o)
        }
        "locate" => {
            let Some(t) = arg(1) else { fail("usage: locate <target>") };
            if t == "screen" {
                out(json!({ "ok": true, "what": "screen" }));
            }
            let Some(w) = resolve(t) else { fail(&no_window(t)) };
            out(json!({ "ok": true, "window": win_info(&w) }))
        }
        "capture" => {
            let (Some(file), Some(target)) = (arg(1), arg(2)) else { fail("usage: capture <out> <target> [max] [thumb thumbMax]") };
            let max = arg(3).and_then(|m| m.parse().ok());
            let thumb = arg(4);
            let thumb_max = arg(5).and_then(|m| m.parse().ok()).unwrap_or(900);
            let (shot, mut o) = if target == "screen" {
                let m = win::primary();
                let Some(s) = capture::grab_screen(m.px) else { fail("Screen capture failed.") };
                (s, json!({ "ok": true, "file": file, "what": "screen", "bounds": m.pt().ints() }))
            } else {
                let Some(w) = resolve(target) else { fail(&no_window(target)) };
                let Some((s, _)) = capture::grab_window(win::hwnd(w.id)) else { fail("Window capture failed.") };
                (s, json!({ "ok": true, "file": file, "window": win_info(&w) }))
            };
            match capture::save(&shot, file, max, 85) {
                Ok(px) => o["pixels"] = json!(px),
                Err(e) => fail(&format!("Couldn't save the screenshot: {e}")),
            }
            if let Some(t) = thumb {
                let _ = capture::save(&shot, t, Some(thumb_max), 72);
            }
            out(o)
        }
        "select" => {
            let Some(file) = arg(1) else { fail("usage: select <out>") };
            match select::select(file) {
                Ok(Some(_)) => out(json!({ "ok": true, "file": file })),
                Ok(None) => out(json!({ "ok": false, "cancelled": true })),
                Err(e) => fail(&e),
            }
        }
        "ui" => {
            let Some(w) = arg(1).and_then(resolve) else { fail("No matching window is open.") };
            let tree = uia::Tree::of_window(&w);
            let items: Vec<Value> = tree.walk(w.r, 260).into_iter().map(|c| c.1).collect();
            // ui <target> controls: just the controls (to re-find ids before acting), without the page's text.
            if arg(2) == Some("controls") {
                out(json!({ "ok": true, "window": win_info(&w), "controls": items }));
            }
            let (on, off) = tree.scan_text(w.r);
            let note = if items.is_empty() { "This app shares no controls. Use a screenshot plus click at coordinates instead." } else { "" };
            let stamp = (arg(2) == Some("preview")).then(|| logic::control_stamp(&w, items.iter()));
            let mut result = json!({ "ok": true, "window": win_info(&w), "controls": items, "texts": logic::page_text(on, 5000), "elsewhere": logic::offscreen_text(off, 4000), "note": note });
            if let Some(stamp) = stamp {
                if win::front_hwnd() != win::hwnd(w.id) {
                    fail("The front window changed before the click.");
                }
                result["stamp"] = stamp.into();
            }
            out(result)
        }
        "locate-control" => {
            let (Some(w), Some(id)) = (arg(1).and_then(resolve), arg(2).and_then(|s| s.parse::<usize>().ok())) else { fail("usage: locate-control <target> <id>") };
            let items = uia::Tree::of_window(&w).walk(w.r, 260);
            if id < 1 || id > items.len() {
                fail(&format!("No control {id} in {}. Read the window again.", w.app));
            }
            out(json!({ "ok": true, "window": win_info(&w), "control": items[id - 1].1 }))
        }
        "refine" => {
            let Some(list) = arg(1).and_then(|s| serde_json::from_str::<Vec<Vec<f64>>>(s).ok()) else { fail("usage: refine '[[x,y,w,h],...]' [window:<id>]") };
            let w = arg(2).and_then(resolve);
            let boxes: Vec<Value> = capture::refine(&list, w.as_ref()).into_iter().map(|r| r.map_or(Value::Null, |r| json!(r.tenths()))).collect();
            out(json!({ "ok": true, "boxes": boxes }))
        }
        "ocr-find" => {
            let (Some(t), Some(text)) = (arg(1), arg(2)) else { fail("usage: ocr-find <target> <text> [all]") };
            let w = if t == "screen" { None } else { Some(resolve(t).unwrap_or_else(|| fail("No matching window is open."))) };
            match ocr::ocr_find(w.as_ref(), text, arg(3) == Some("all")) {
                Ok(m) => out(json!({ "ok": true, "matches": m })),
                Err(e) => fail(&e),
            }
        }
        // Looks through every window of the app ("app:X"), or every window on screen ("screen"), front to back.
        "find-text" => {
            let (Some(t), Some(q)) = (arg(1), arg(2)) else { fail("usage: find-text <target> <text>") };
            let wins: Vec<logic::Win> = if t == "screen" {
                windows()
            } else if t == "front" {
                resolve("front").map(|f| windows().into_iter().filter(|w| w.pid == f.pid).collect()).unwrap_or_default()
            } else if let Some(name) = t.strip_prefix("app:") {
                windows().into_iter().filter(|w| app_matches(&w.app, &w.exe, name)).collect()
            } else {
                resolve(t).into_iter().collect()
            };
            if wins.is_empty() {
                fail("No matching window is open.");
            }
            let search = || {
                let mut all: Vec<Value> = vec![];
                for (z, w) in wins.iter().take(12).enumerate() {
                    for (i, (_, mut m)) in uia::Tree::of_window(w).find_text(w.r, q, false, 8).into_iter().enumerate() {
                        m["window"] = win_info(w);
                        m["rank"] = (z * 100 + i).into();
                        all.push(m);
                    }
                }
                all
            };
            let mut all = search();
            let whole = |m: &Value| whole_match(m["match"].as_str().unwrap_or(""), m["text"].as_str().unwrap_or(""), q);
            // "scroll": nothing whole on screen, so bring it into view in the frontmost window that has it, then look again.
            if arg(3) == Some("scroll") && !all.iter().any(whole) && wins.iter().take(12).any(|w| scroll_to_text(w, q)) {
                all = search();
            }
            // Exact text in any window beats a partial match in the front one.
            let ql = logic::text_fold(q.trim());
            let (exact, rest): (Vec<Value>, Vec<Value>) = all.into_iter().partition(|m| logic::text_fold(m["text"].as_str().unwrap_or("").trim()) == ql);
            out(json!({ "ok": true, "matches": exact.into_iter().chain(rest).take(8).collect::<Vec<_>>() }))
        }
        "open" => out(launch::open(arg(1).unwrap_or(""))),
        // Brings one window (window:<id>, or an app's main window) to the front: "switch to the YouTube window".
        // raise window:<id> tab <title>: that tab of a browser window first (`tabs` lists them). A window that's
        // minimised (`windows all` lists those) is brought back up first.
        "raise" => {
            let t = arg(1).unwrap_or("");
            let w = match resolve(t) {
                Some(w) => w,
                None => {
                    let Some(m) = win::minimised(t) else { fail(&no_window(t)) };
                    if logic::hands_off(&m.exe).is_some() {
                        fail("Blocked for safety: I never work in that app.");
                    }
                    win::restore(&m).unwrap_or_else(|| fail(&no_window(t)))
                }
            };
            if logic::hands_off(&w.exe).is_some() {
                fail("Blocked for safety: I never work in that app.");
            }
            if arg(2) == Some("tab") {
                let title = arg(3).unwrap_or("");
                if !logic::is_browser(&w.exe) || !uia::select_tab(&w, title) {
                    fail(&format!("Couldn't bring that tab forward in {}.", w.app));
                }
            }
            if !win::raise_window(&w) {
                fail(&format!("Windows kept {} from coming to the front. Ask the user to click its window once.", w.app));
            }
            // The title as it is now: picking a tab changes it.
            let now = resolve(&format!("window:{}", w.id)).unwrap_or(w);
            out(json!({ "ok": true, "window": win_info(&now) }))
        }
        // winstate <target> min|max|restore: minimise, maximise or restore a window.
        "winstate" => {
            let t = arg(1).unwrap_or("");
            let how = arg(2).unwrap_or("");
            let Some(w) = resolve(t) else { fail(&no_window(t)) };
            if logic::hands_off(&w.exe).is_some() {
                fail("Blocked for safety: I never work in that app.");
            }
            if !win::set_state(&w, how) {
                fail("usage: winstate <target> min|max|restore");
            }
            out(json!({ "ok": true, "window": win_info(&w) }))
        }
        "act" => {
            let Some(plan) = arg(1) else { fail("bad plan") };
            act::act(plan)
        }
        // secret-* is handled by the sidecar on Windows (secrets.mjs).
        other => fail(&format!("unknown command {other}")),
    }
}

/// Scrolls the best whole match for `q` that's out of view into view. True if something was scrolled.
#[cfg(windows)]
fn scroll_to_text(w: &logic::Win, q: &str) -> bool {
    let tree = uia::Tree::of_window(w);
    let Some((e, _)) = tree.find_text(w.r, q, true, 8).into_iter().find(|m| {
        logic::whole_match(m.1["match"].as_str().unwrap_or(""), m.1["text"].as_str().unwrap_or(""), q) && !m.0.r.is_some_and(|f| w.r.intersects(&f))
    }) else {
        return false;
    };
    let mut cur = tree.index_of(&e.el);
    for _ in 0..4 {
        let Some(c) = cur else { break };
        if uia::scroll_into_view(&tree.nodes[c].el) {
            std::thread::sleep(std::time::Duration::from_millis(350));
            return true;
        }
        cur = tree.nodes[c].parent;
    }
    false
}

/// `--smoke`: the real helper against a real app, the way the sidecar calls it (each command its own run).
#[cfg(windows)]
mod smoke {
    use crate::logic::{app_matches, hands_off};
    use serde_json::{json, Value};
    use std::process::{Command, Stdio};
    use std::thread::sleep;
    use std::time::{Duration, Instant};

    fn hands(args: &[&str]) -> Value {
        let exe = std::env::current_exe().expect("own path");
        let o = Command::new(exe).args(args).stderr(Stdio::null()).output().expect("run helper");
        let text = String::from_utf8_lossy(&o.stdout);
        serde_json::from_str(text.trim().lines().last().unwrap_or("{}")).unwrap_or(json!({}))
    }

    fn serve_two(cmds: &[Value]) -> Vec<Value> {
        use std::io::{BufRead, BufReader, Write};
        let exe = std::env::current_exe().expect("own path");
        let Ok(mut p) = Command::new(exe).arg("serve").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return vec![] };
        let mut input = p.stdin.take().expect("stdin");
        let mut lines = BufReader::new(p.stdout.take().expect("stdout")).lines();
        let mut got = vec![];
        for c in cmds {
            let _ = writeln!(input, "{c}");
            let _ = input.flush();
            match lines.next() {
                Some(Ok(l)) => got.push(serde_json::from_str(&l).unwrap_or(json!({}))),
                _ => break,
            }
        }
        drop(input);
        let _ = p.wait();
        got
    }

    fn wait_window(pred: impl Fn(&Value) -> bool) -> Option<Value> {
        let until = Instant::now() + Duration::from_secs(20);
        while Instant::now() < until {
            if let Some(w) = hands(&["windows"])["windows"].as_array().and_then(|l| l.iter().find(|w| pred(w)).cloned()) {
                return Some(w);
            }
            sleep(Duration::from_millis(300));
        }
        None
    }

    fn kill(pid: u64) {
        let _ = Command::new("taskkill").args(["/F", "/PID", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }

    pub fn run() -> ! {
        let mut bad = 0;
        let mut check = |name: &str, ok: bool, detail: String| {
            println!("{} {name}{}", if ok { "ok" } else { "FAIL" }, if ok || detail.is_empty() { String::new() } else { format!(" ({detail})") });
            bad += usize::from(!ok);
        };
        let phrase = "Engine smoke 4711 Grüße \u{1F600}";
        let _ = Command::new("notepad.exe").spawn();
        let is_notepad = |w: &Value| app_matches(w["app"].as_str().unwrap_or(""), "", "notepad") || w["title"].as_str().unwrap_or("").contains("Notepad");
        let Some(win) = wait_window(is_notepad) else {
            println!("FAIL windows lists Notepad ({})", hands(&["windows"]));
            std::process::exit(1)
        };
        check("windows lists Notepad", true, String::new());
        let id = win["id"].as_i64().unwrap_or(0);
        let target = format!("window:{id}");

        let loc = hands(&["locate", "app:Notepad"]);
        check("locate app:Notepad finds it", loc["window"]["id"].as_i64() == Some(id), loc.to_string());

        // serve: the same commands, one per line, from one running helper.
        let served = serve_two(&[json!(["locate", "app:Notepad"]), json!(["bogus"])]);
        check("serve answers each command on its own line", served.len() == 2 && served[0]["window"]["id"].as_i64() == Some(id) && served[1]["ok"] == json!(false), format!("{served:?}"));

        let file = std::env::temp_dir().join(format!("engine-smoke-{}.jpg", std::process::id()));
        let file_s = file.to_string_lossy().to_string();
        let cap = hands(&["capture", &file_s, &target, "1568"]);
        let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
        check("capture writes a JPEG", cap["ok"] == json!(true) && size > 1000, cap.to_string());
        let (px, b) = (&cap["pixels"], &cap["window"]["bounds"]);
        let ratio = |a: &Value, i: usize, j: usize| a[i].as_f64().unwrap_or(0.0) / a[j].as_f64().unwrap_or(1.0).max(1.0);
        check("its picture has the window's shape", (ratio(px, 0, 1) / ratio(b, 2, 3).max(0.01) - 1.0).abs() <= 0.02, format!("pixels {px}, bounds {b}"));
        let _ = std::fs::remove_file(&file);

        let ui = hands(&["ui", &target]);
        let field = ui["controls"].as_array().and_then(|c| c.iter().find(|c| ["text field", "text area"].contains(&c["role"].as_str().unwrap_or(""))).cloned());
        check("ui finds the text box", field.is_some(), ui.to_string());
        if let Some(f) = field {
            let plan = json!({ "window": id, "steps": [{ "do": "fill", "id": f["id"], "text": phrase }] }).to_string();
            let r = hands(&["act", &plan]);
            check("act fills it", r["ok"] == json!(true), r.to_string());
            let ui = hands(&["ui", &target, "controls"]);
            let shows = ui["controls"].as_array().is_some_and(|c| c.iter().any(|c| c["value"].as_str().unwrap_or("").contains(phrase)));
            check("ui shows what was typed", shows, ui.to_string());
            sleep(Duration::from_millis(400));
            let o = hands(&["ocr-find", &target, "4711"]);
            if o["error"].as_str().is_some_and(|e| e.contains("no OCR language")) {
                println!("skip ocr-find: {}", o["error"].as_str().unwrap_or(""));
            } else {
                check("ocr-find reads it off the window", o["matches"].as_array().is_some_and(|m| !m.is_empty()), o.to_string());
            }
        }

        // A terminal is never typed in.
        let mut term = Command::new("cmd.exe").args(["/k", "title EngineSmoke"]).spawn().ok();
        match wait_window(|w| w["title"].as_str().unwrap_or("").contains("EngineSmoke")) {
            Some(t) => {
                let plan = json!({ "window": t["id"], "steps": [{ "do": "type", "text": "echo hi" }] }).to_string();
                let r = hands(&["act", &plan]);
                check("act refuses a terminal", r["error"].as_str().unwrap_or("").starts_with("Blocked for safety"), r.to_string());
            }
            None => check("act refuses a terminal", hands_off("cmd").is_some(), "no console window showed up".into()),
        }
        if let Some(t) = term.as_mut() {
            let _ = t.kill();
        }
        if let Some(pid) = notepad_pid(id) {
            kill(pid);
        }
        std::process::exit(i32::from(bad > 0))
    }

    fn notepad_pid(id: i64) -> Option<u64> {
        Some(crate::win::pid_of(crate::win::hwnd(id)) as u64).filter(|&p| p != 0)
    }
}
