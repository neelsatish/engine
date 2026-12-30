// Receipts for the narrow Instant grammar. Insertion is not evidence of consumption.
use super::*;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::*;

fn target(w: &Win, wheel: bool) -> Option<HWND> {
    let root = hwnd(w.id);
    if front_hwnd() != root || front_pid() != Some(w.pid) {
        return None;
    }
    unsafe {
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as _,
            ..Default::default()
        };
        GetGUIThreadInfo(0, &mut info).ok()?;
        let h = if wheel {
            let (x, y) = center(&w.r);
            let (x, y) = pt_to_px(x, y);
            WindowFromPoint(POINT { x, y })
        } else {
            info.hwndFocus
        };
        (!h.0.is_null() && GetAncestor(h, GA_ROOT) == root && info.hwndActive == root).then_some(h)
    }
}

// No contents, clipboard, or password fields. Unsupported controls stay unverified.
fn sample(h: HWND, action: &str) -> Option<i64> {
    let class = class_of(h).to_ascii_lowercase();
    if !(class == "edit" || class.starts_with("windowsforms10.edit.")) || unsafe { GetWindowLongW(h, GWL_STYLE) } & 0x20 != 0 {
        return None;
    }
    let query = |msg| {
        let mut value = 0;
        let ok = unsafe {
            SendMessageTimeoutW(
                h,
                msg,
                WPARAM(0),
                LPARAM(0),
                SMTO_BLOCK | SMTO_ABORTIFHUNG,
                30,
                Some(&mut value),
            )
        };
        (ok.0 != 0).then_some(value as i64)
    };
    match action {
        "cmd+a" => {
            let len = query(WM_GETTEXTLENGTH)?;
            if !(1..65535).contains(&len) {
                return None;
            }
            Some((query(0xb0)? == len << 16) as i64) // EM_GETSEL
        }
        "cmd+v" => query(WM_GETTEXTLENGTH),
        _ => query(0xce), // EM_GETFIRSTVISIBLELINE
    }
}

fn effect(action: &str, a: i64, b: i64) -> bool {
    match action {
        "cmd+a" => a == 0 && b == 1,
        "cmd+v" => a != b,
        "up" | "pageup" => b < a,
        _ => b > a,
    }
}

pub(super) fn run(c: &mut Ctx, steps: &[Value]) -> ! {
    let w = &c.w.clone();
    let Some(s) = steps.first() else {
        crate::fail("Empty input plan")
    };
    let wheel = s_str(s, "do") == Some("scroll");
    let action = s_str(s, if wheel { "direction" } else { "key" }).unwrap_or("");
    let inputs = match (wheel, action) {
        (true, "up" | "down") if steps.len() == 1 => {
            vec![mouse_input(MOUSEEVENTF_WHEEL, if action == "up" { 120 } else { -120 })]
        }
        (false, "cmd+a" | "cmd+v" | "pagedown" | "pageup")
            if steps
                .iter()
                .all(|v| s_str(v, "do") == Some("key") && s_str(v, "key") == Some(action))
                && (steps.len() == 1 || action.starts_with("page")) =>
        {
            let (mods, vk) = parse_combo(action).unwrap();
            chord(mods, vk)
        }
        _ => crate::fail("Invalid checked input plan"),
    };
    let reps = if wheel {
        s.get("amount").and_then(Value::as_u64).unwrap_or(5).clamp(1, 30) as usize
    } else {
        steps.len()
    };
    let requested = inputs.len() * reps;
    let mut inserted = 0;
    let mut control = None;
    let mut verified = true;
    let mut run = || -> Option<()> {
        // The active editor can change during the idle wait even if the window
        // stays in front. Bind keyboard actions before yielding to the user.
        let initial = if !wheel && front_hwnd() == hwnd(w.id) {
            let h = target(w, false)?;
            control = Some(h.0 as isize);
            Some(h)
        } else {
            None
        };
        if cancelled() || front_hands_off().is_some() || !take_real() || cancelled() {
            return None;
        }
        if initial.is_some() && target(w, false) != initial {
            return None;
        }
        if !raise_window(w) || cancelled() {
            return None;
        }
        let h = target(w, wheel)?;
        if initial.is_some_and(|first| first != h) {
            return None;
        }
        control = Some(h.0 as isize);
        let point = center(&w.r);
        if wheel {
            c.emit_step("scroll", None, Some(point), action, None);
            move_to(point.0, point.1);
            ms(30);
        }
        for i in 0..reps {
            if !wheel {
                c.i = i;
                c.emit_step("key", None, None, action, None);
            }
            let before = sample(h, action);
            if cancelled() || input_held() || target(w, wheel) != Some(h) {
                return None;
            }
            let n = send(&inputs) as usize;
            inserted += n;
            if n != inputs.len() {
                // Release only keys held by the accepted prefix. Never resend key-down.
                if !wheel && n > 0 {
                    let start = n.max(inputs.len() - n);
                    send(&inputs[start..]);
                }
                return None;
            }
            // Wait for the control, not a blanket rendering delay. Keep ordinary
            // spacing on opaque controls. Never send an extra notch to "confirm".
            let until = Instant::now() + Duration::from_millis(if wheel { 40 } else { 50 });
            loop {
                ms(if before.is_some() {
                    8
                } else if wheel {
                    40
                } else {
                    50
                });
                if cancelled() || target(w, wheel) != Some(h) {
                    return None;
                }
                if before.zip(sample(h, action)).is_some_and(|(a, b)| effect(action, a, b)) {
                    break;
                }
                if before.is_none() || Instant::now() >= until {
                    verified = false;
                    break;
                }
            }
        }
        Some(())
    };
    let complete = run().is_some();
    let status = if cancelled() {
        "stopped"
    } else if inserted == 0 {
        "not_sent"
    } else if complete && verified {
        "verified"
    } else {
        "sent"
    };
    let mut result = json!({"ok":complete,"window":win_info(w),"done":[],"delivery":{"status":status,"requested":requested,"inserted":inserted,"window":w.id,"control":control}});
    if complete {
        result["done"] = json!([format!("sent {action}")]);
    } else {
        result["error"] = json!("Input stopped before confirmation.");
    }
    out(result)
}
