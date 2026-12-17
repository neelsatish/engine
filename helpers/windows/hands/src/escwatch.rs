// Esc twice within a second stops Engine, from any app (Skydive's way out). A low-level keyboard hook only watches:
// every Esc still reaches the app in front, Engine's own typed keys (injected) never count, and holding Esc down
// (auto-repeat) is one press. Runs on a thread of its own in `serve`, which is always running on Windows.
// A double Esc stops the act run in progress (CANCEL) and tells the sidecar ("!" line on stderr), which stops the
// rest: the request, a Live call, speech.
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
use windows::Win32::UI::WindowsAndMessaging::{CallNextHookEx, GetMessageW, SetWindowsHookExW, KBDLLHOOKSTRUCT, LLKHF_INJECTED, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP};

static DOWN: AtomicBool = AtomicBool::new(false);
static LAST: AtomicU32 = AtomicU32::new(0);

unsafe extern "system" fn hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code >= 0 && lp.0 != 0 {
        let k = &*(lp.0 as *const KBDLLHOOKSTRUCT);
        if k.vkCode == u32::from(VK_ESCAPE.0) && (k.flags.0 & LLKHF_INJECTED.0) == 0 {
            let msg = wp.0 as u32;
            if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) && !DOWN.swap(true, Ordering::SeqCst) {
                // A fresh press (not auto-repeat). Times are the hook's own millisecond ticks; 0 means "no first press".
                let now = k.time.max(1);
                let last = LAST.swap(now, Ordering::SeqCst);
                if crate::logic::double_tap(last, now) {
                    LAST.store(0, Ordering::SeqCst);
                    crate::CANCEL.store(true, Ordering::SeqCst);
                    crate::event(serde_json::json!({ "ev": "esc2" }));
                }
            } else if msg == WM_KEYUP || msg == WM_SYSKEYUP {
                DOWN.store(false, Ordering::SeqCst);
            }
        }
    }
    CallNextHookEx(None, code, wp, lp)
}

pub fn start() {
    std::thread::spawn(|| unsafe {
        if SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), None, 0).is_err() {
            return;
        }
        // A low-level hook is called through this thread's message loop.
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).as_bool() {}
    });
}
