//! "What's Claude got left?": what the Claude desktop app's Code sessions are doing, read straight from the files
//! the app and Claude Code keep on disk, so the answer is instant and needs no model.
//!
//! - `%LOCALAPPDATA%\Claude-Data\<package>\claude-code-sessions\<account>\<org>\local_<id>.json` (or
//!   `%APPDATA%\Claude\claude-code-sessions\…` for a non-Store install): each session's title, archive flag, last
//!   activity and the app's one-line status of its last turn (`postTurnSummary`).
//! - `~/.claude/sessions/<pid>.json`: the Claude Code process behind a session and whether it's busy or idle.
//! - `~/.claude/projects/<project>/<cli session>.jsonl`: the transcript, whose last `update_plan` call is the
//!   session's task list.

use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

/// A session idle longer than this is old news, whatever its last status said.
const RECENT_MS: i64 = 48 * 3600 * 1000;
/// How much of a transcript's end is read for its task list. shortcut: a plan set further back than this in one
/// long turn is missed; read backwards in chunks if that shows up.
const TAIL_BYTES: u64 = 8 * 1024 * 1024;
/// How many sessions each part names before "and N more".
const NAMED: usize = 4;

/// Whether the person is asking what Claude still has to do ("what's left", "what is Claude working on?").
pub fn asks(text: &str) -> bool {
    let t: String = text
        .to_lowercase()
        .replace(['’', '‘'], "'")
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '\'' || c == ' ' { c } else { ' ' })
        .collect();
    let t = format!(" {} ", t.split_whitespace().collect::<Vec<_>>().join(" "))
        .replace(" whats ", " what's ")
        .replace(" what is ", " what's ");
    let t = t.trim();
    let elsewhere = ["schedule", "calendar", "battery", "storage", "disk", "space", "budget", "money"];
    if elsewhere.iter().any(|w| t.contains(w)) {
        return false;
    }
    if t == "what's left" || t.starts_with("what's left to do") || t.starts_with("what's left for today") {
        return true;
    }
    let command = ["open ", "close ", "launch ", "start ", "quit ", "ask claude", "tell claude", "have claude", "get claude", "make claude"];
    t.contains("claude")
        && !command.iter().any(|c| t.starts_with(c))
        && ["left", "doing", "working on", "up to", "status", "busy", "running"].iter().any(|w| t.contains(w))
}

/// One Code session as the answer needs it.
#[derive(Debug, Default)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub busy: bool,
    /// The app's category for the last turn: completed, blocked, review_ready, …
    pub category: String,
    pub detail: String,
    pub needs: String,
    pub parent: String,
    /// The task list: (step, status) with status pending, in_progress or completed.
    pub plan: Vec<(String, String)>,
}

/// Reads every recent, unarchived Code session, with live status and task lists for the busy ones. `None` when
/// the Claude desktop app's session folder can't be found at all.
pub fn sessions() -> Option<Vec<Session>> {
    let roots = session_roots();
    if roots.is_empty() {
        return None;
    }
    let live = live_status();
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    let mut out = Vec::new();
    for root in roots {
        for file in subdirs(&root).iter().flat_map(|a| subdirs(a)).flat_map(|o| fs::read_dir(o).into_iter().flatten().flatten()) {
            let name = file.file_name().to_string_lossy().to_string();
            if !(name.starts_with("local_") && name.ends_with(".json")) {
                continue;
            }
            let Some(d) = fs::read_to_string(file.path()).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) else { continue };
            if d["isArchived"].as_bool() == Some(true) {
                continue;
            }
            let id = d["sessionId"].as_str().unwrap_or_default().to_string();
            let busy = live.get(&id).is_some_and(|s| s != "idle");
            let last = d["lastActivityAt"].as_i64().unwrap_or(0);
            if !busy && now - last > RECENT_MS {
                continue;
            }
            let s = &d["postTurnSummary"];
            let text = |v: &Value| v.as_str().unwrap_or_default().trim().to_string();
            let mut session = Session {
                id,
                title: text(&d["title"]),
                busy,
                category: text(&s["status_category"]),
                detail: text(&s["status_detail"]),
                needs: text(&s["needs_action"]),
                parent: text(&d["spawnedFrom"]["sessionId"]),
                plan: Vec::new(),
            };
            if busy {
                if let Some(t) = d["cliSessionId"].as_str().and_then(transcript) {
                    session.plan = plan(&tail(&t));
                }
            }
            out.push(session);
        }
    }
    Some(out)
}

/// Where the desktop app keeps its Code sessions: the Store install's package folder(s), else the classic install's.
fn session_roots() -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let mut roots: Vec<PathBuf> = env("LOCALAPPDATA")
        .map(|l| subdirs(&l.join("Claude-Data")).into_iter().map(|p| p.join("claude-code-sessions")).collect())
        .unwrap_or_default();
    roots.extend(env("APPDATA").map(|a| a.join("Claude").join("claude-code-sessions")));
    roots.retain(|r| r.is_dir());
    roots
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()
}

fn claude_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".claude"))
}

/// Desktop session id → the status of the live Claude Code process behind it (busy, idle, …). A pid file whose
/// process has gone is ignored.
fn live_status() -> HashMap<String, String> {
    let Some(dir) = claude_home().map(|h| h.join("sessions")) else { return HashMap::new() };
    let Ok(mut sys) = sysinfo::System::new() else { return HashMap::new() };
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| serde_json::from_str::<Value>(&fs::read_to_string(e.path()).ok()?).ok())
        .filter(|d| d["pid"].as_u64().is_some_and(|p| sys.process(sysinfo::Pid::from_u32(p as u32)).is_some()))
        .filter_map(|d| Some((d["hostSessionId"].as_str()?.to_string(), d["status"].as_str().unwrap_or("idle").to_string())))
        .collect()
}

/// The transcript file for a Claude Code session id, in whichever project folder it lives.
fn transcript(cli: &str) -> Option<PathBuf> {
    subdirs(&claude_home()?.join("projects")).into_iter().map(|p| p.join(format!("{cli}.jsonl"))).find(|p| p.is_file())
}

/// The last `TAIL_BYTES` of a file, from the first whole line.
fn tail(path: &Path) -> String {
    let Ok(mut f) = fs::File::open(path) else { return String::new() };
    let len = f.metadata().map_or(0, |m| m.len());
    let from = len.saturating_sub(TAIL_BYTES);
    let mut bytes = Vec::new();
    if f.seek(SeekFrom::Start(from)).is_err() || f.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if from == 0 { text } else { text.split_once('\n').map(|(_, rest)| rest.to_string()).unwrap_or_default() }
}

/// The task list as it stands after a transcript's last `update_plan` calls. A `wrap_up` after them means the
/// turn finished and checked the list off, so there's no open list.
pub fn plan(transcript: &str) -> Vec<(String, String)> {
    let mut plan: Vec<(String, String)> = Vec::new();
    for line in transcript.lines().filter(|l| l.contains("mcp__ccd_turn__")) {
        let Ok(d) = serde_json::from_str::<Value>(line) else { continue };
        if d["type"] != "assistant" {
            continue;
        }
        for b in d["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_use") {
            let (name, input) = (b["name"].as_str().unwrap_or_default(), &b["input"]);
            if name.ends_with("__wrap_up") {
                plan.clear();
            } else if name.ends_with("__update_plan") {
                if let Some(items) = input["items"].as_array() {
                    plan = items
                        .iter()
                        .map(|i| (i["content"].as_str().unwrap_or_default().to_string(), i["status"].as_str().unwrap_or("pending").to_string()))
                        .collect();
                }
                if input["advance"].as_bool() == Some(true) {
                    if let Some(step) = plan.iter_mut().find(|s| s.1 == "in_progress") {
                        step.1 = "completed".into();
                    }
                    if let Some(step) = plan.iter_mut().find(|s| s.1 == "pending") {
                        step.1 = "in_progress".into();
                    }
                }
                for n in input["done"].as_array().into_iter().flatten().filter_map(Value::as_u64) {
                    if let Some(step) = plan.get_mut((n as usize).wrapping_sub(1)) {
                        step.1 = "completed".into();
                    }
                }
                if let Some(step) = input["start"].as_u64().and_then(|n| plan.get_mut((n as usize).wrapping_sub(1))) {
                    step.1 = "in_progress".into();
                }
            }
        }
    }
    plan
}

/// The answer, shown in the chat and spoken. Each line is one sentence, so speech starts after the first one.
/// `engine_jobs` is Engine's own agents: (running, queued).
pub fn report(sessions: Option<Vec<Session>>, engine_jobs: (usize, usize)) -> String {
    let Some(sessions) = sessions else {
        return "I can't find the Claude app's sessions on this PC, so I can't see what Claude has left.".into();
    };
    let busy: Vec<&Session> = sessions.iter().filter(|s| s.busy).collect();
    // An idle session whose own side session is still working is waiting on that, not on you.
    let waiting: Vec<&Session> = sessions
        .iter()
        .filter(|s| !s.busy && !busy.iter().any(|b| b.parent == s.id))
        .filter(|s| !s.needs.is_empty() || matches!(s.category.as_str(), "blocked" | "review_ready" | "needs_input"))
        .collect();
    let queued: usize = busy.iter().map(|s| s.plan.iter().filter(|p| p.1 == "pending").count()).sum();
    let (agents, agents_queued) = engine_jobs;

    if busy.is_empty() && waiting.is_empty() && agents + agents_queued == 0 {
        return "Claude has nothing left right now. No session is working and none is waiting on you.".into();
    }
    let mut lines = vec![format!(
        "Claude has {} working and {} waiting on you.",
        count(busy.len(), "session"),
        waiting.len()
    )];
    for s in busy.iter().take(NAMED) {
        let total = s.plan.len();
        let now = s.plan.iter().position(|p| p.1 == "in_progress");
        lines.push(match now {
            Some(i) => format!("Working on {}: step {} of {total}, {}", name(s), i + 1, s.plan[i].0),
            None => format!("Working on {}", name(s)),
        });
    }
    if busy.len() > NAMED {
        lines.push(format!("And {} more working", busy.len() - NAMED));
    }
    for s in waiting.iter().take(NAMED) {
        let why = if !s.needs.is_empty() { &s.needs } else if !s.detail.is_empty() { &s.detail } else { "ready for you to look at" };
        lines.push(format!("Waiting on you: {}, {why}", name(s)));
    }
    if waiting.len() > NAMED {
        lines.push(format!("And {} more waiting on you", waiting.len() - NAMED));
    }
    if queued > 0 {
        lines.push(format!("Queued: {} still to do in those sessions", count(queued, "step")));
    }
    if agents + agents_queued > 0 {
        lines.push(format!("Engine has {} running and {agents_queued} queued", count(agents, "agent")));
    }
    lines.iter().map(|l| sentence(l)).collect::<Vec<_>>().join("\n")
}

fn count(n: usize, noun: &str) -> String {
    format!("{n} {noun}{}", if n == 1 { "" } else { "s" })
}

fn name(s: &Session) -> String {
    if s.title.is_empty() { "an untitled session".into() } else { s.title.replace(['"', '`', '*'], "") }
}

/// A line as one spoken sentence: ends with exactly one full stop (or its own ! or ?).
fn sentence(line: &str) -> String {
    let l = line.trim().trim_end_matches([',', ';', ':', ' ']);
    if l.ends_with(['.', '!', '?']) { l.to_string() } else { format!("{l}.") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hears_whats_left() {
        for asked in [
            "what's left",
            "Whats left?",
            "What’s left to do",
            "What does Claude have left to do for today?",
            "what is claude working on",
            "tell me what Claude is doing",
            "Claude status",
        ] {
            assert!(asks(asked), "{asked}");
        }
        for other in ["open Claude", "Claude.", "what's on today", "what's left on my schedule", "ask Claude to write a poem", "what's left of my battery"] {
            assert!(!asks(other), "{other}");
        }
    }

    #[test]
    fn replays_the_task_list() {
        let call = |input: &str| {
            format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","name":"mcp__ccd_turn__update_plan","input":{input}}}]}}}}"#)
        };
        let t = [
            call(r#"{"items":[{"content":"Read","status":"in_progress"},{"content":"Write","status":"pending"},{"content":"Test","status":"pending"}]}"#),
            call(r#"{"advance":true}"#),
        ]
        .join("\n");
        let p = plan(&t);
        assert_eq!(p.iter().map(|s| s.1.as_str()).collect::<Vec<_>>(), ["completed", "in_progress", "pending"]);
        let wrapped = format!(
            "{t}\n{}",
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__ccd_turn__wrap_up","input":{"recap":"x"}}]}}"#
        );
        assert!(plan(&wrapped).is_empty());
    }

    #[test]
    fn breaks_down_and_speaks_line_by_line() {
        let s = |id: &str, title: &str, busy: bool, category: &str| Session {
            id: id.into(),
            title: title.into(),
            busy,
            category: category.into(),
            ..Default::default()
        };
        let mut rework = s("a", "Cinder UI rework", true, "");
        rework.plan = vec![("Audit".into(), "completed".into()), ("Redesign the apps".into(), "in_progress".into()), ("Ship".into(), "pending".into())];
        let mut parent = s("p", "o1", false, "review_ready");
        parent.detail = "waiting on rework".into();
        let mut blocked = s("b", "Blossom post", false, "blocked");
        blocked.needs = "send the photos".into();
        rework.parent = "p".into();
        let text = report(Some(vec![rework, parent, blocked, s("d", "Done thing", false, "completed")]), (0, 1));
        assert_eq!(
            text,
            "Claude has 1 session working and 1 waiting on you.\n\
             Working on Cinder UI rework: step 2 of 3, Redesign the apps.\n\
             Waiting on you: Blossom post, send the photos.\n\
             Queued: 1 step still to do in those sessions.\n\
             Engine has 0 agents running and 1 queued."
        );
        // Each line is its own spoken sentence.
        assert_eq!(crate::narrate::sentences(&text).len(), 5);
        assert!(report(Some(vec![]), (0, 0)).starts_with("Claude has nothing left"));
        assert!(report(None, (0, 0)).starts_with("I can't find"));
    }

    /// Prints the answer for this PC's real sessions. Run with `cargo test real_sessions -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_sessions() {
        println!("{}", report(sessions(), (0, 0)));
    }
}
