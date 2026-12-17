// The screen feed: while it's on (`serve` gets "frames on <dir>"), the front window is looked at about every 400 ms.
// A picture is kept only when it changed (a small grey thumbnail compared with the last kept one, logic::changed) or
// another window came to the front, saved as a JPEG the same size as `capture`'s (so its pixels map to the screen the
// same way), and announced on stderr: !{"ev":"frame","file":…,"window":…,"pixels":[w,h],"at":ms}. Every look also
// sends !{"ev":"beat","win":id,"at":ms}, so the sidecar knows the newest frame still shows the screen as it is.
// The sidecar uses the newest frame instead of capturing (a request's first look), and pushes frames into a Live call.
use crate::capture::{grab_screen, save};
use crate::logic::{changed, thumb};
use crate::win::{frame_px, hwnd, resolve, win_info};
use serde_json::json;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static ON: AtomicBool = AtomicBool::new(false);
static GEN: AtomicU64 = AtomicU64::new(0);
static DIR: Mutex<String> = Mutex::new(String::new());
const EVERY: Duration = Duration::from_millis(400);

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// "frames on <dir>" / "frames off".
pub fn command(line: &str) {
    let rest = line.trim().strip_prefix("frames").unwrap_or("").trim();
    if let Some(dir) = rest.strip_prefix("on").map(str::trim).filter(|d| !d.is_empty()) {
        *DIR.lock().unwrap() = dir.to_string();
        if !ON.swap(true, Ordering::SeqCst) {
            let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
            std::thread::spawn(move || run(gen));
        }
    } else {
        ON.store(false, Ordering::SeqCst);
        GEN.fetch_add(1, Ordering::SeqCst);
    }
}

fn run(gen: u64) {
    let mut last: Option<(i64, Vec<u8>, [i64; 4])> = None;
    let mut n: u64 = 0;
    while ON.load(Ordering::SeqCst) && GEN.load(Ordering::SeqCst) == gen {
        if let Some(w) = resolve("front") {
            let fr = frame_px(hwnd(w.id));
            if let Some(shot) = grab_screen(fr) {
                let t = thumb(&shot.rgba, shot.w, shot.h);
                let b = w.r.ints();
                let fresh = match &last {
                    Some((id, old, ob)) => *id != w.id || *ob != b || changed(old, &t),
                    None => true,
                };
                if fresh {
                    let dir = DIR.lock().unwrap().clone();
                    // Four files in turn: the sidecar reads one long before it's written again.
                    let file = format!("{}\\frame-{}.jpg", dir.trim_end_matches(['\\', '/']), n % 4);
                    n += 1;
                    if let Ok(px) = save(&shot, &file, Some(1568), 80) {
                        crate::event(json!({ "ev": "frame", "file": file, "window": win_info(&w), "pixels": px, "at": now_ms() }));
                        last = Some((w.id, t, b));
                    }
                }
                crate::event(json!({ "ev": "beat", "win": w.id, "at": now_ms() }));
            }
        }
        std::thread::sleep(EVERY);
    }
}
