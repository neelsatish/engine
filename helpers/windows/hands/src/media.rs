// `media`: what is playing on this computer, and play / pause / next / previous sent to it by name instead of the
// play-pause key. That key is a blind toggle: "pause" with nothing playing starts whatever played last, and "play"
// pauses what is already playing. Windows keeps a session per app that plays media (the same list as the volume
// flyout's media card: Spotify, a browser tab, a video player), each with a state and a title; a command is sent to
// the session it is meant for (logic.rs media_targets) and only when it changes something.
use crate::logic::{media_app_name, media_targets, MediaKind};
use serde_json::{json, Value};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};

fn status_word(s: Status) -> &'static str {
    match s {
        Status::Playing => "playing",
        Status::Paused => "paused",
        Status::Stopped => "stopped",
        Status::Changing => "changing",
        Status::Opened => "opened",
        _ => "closed",
    }
}

struct Info {
    session: Session,
    app: String,
    status: Status,
    current: bool,
}

fn sessions() -> Result<Vec<Info>, String> {
    let err = |e: windows::core::Error| e.message().to_string();
    let manager = Manager::RequestAsync().map_err(err)?.join().map_err(err)?;
    let current_id = manager.GetCurrentSession().ok().and_then(|s| s.SourceAppUserModelId().ok()).map(|s| s.to_string());
    let list = manager.GetSessions().map_err(err)?;
    let mut out = vec![];
    for i in 0..list.Size().unwrap_or(0) {
        let Ok(session) = list.GetAt(i) else { continue };
        let id = session.SourceAppUserModelId().map(|s| s.to_string()).unwrap_or_default();
        let status = session.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).unwrap_or(Status::Closed);
        let current = current_id.as_deref() == Some(id.as_str()) && !out.iter().any(|o: &Info| o.current);
        out.push(Info { session, app: media_app_name(&id), status, current });
    }
    Ok(out)
}

fn describe(i: &Info) -> Value {
    let mut o = json!({ "app": i.app, "status": status_word(i.status) });
    if i.current {
        o["current"] = true.into();
    }
    // The title and artist are asked of the app itself and can be missing or slow: left out then, never waited on long.
    if let Ok(p) = i.session.TryGetMediaPropertiesAsync().and_then(|a| a.join()) {
        let text = |r: windows::core::Result<windows::core::HSTRING>| r.map(|s| s.to_string()).unwrap_or_default();
        let (title, artist, album) = (text(p.Title()), text(p.Artist()), text(p.AlbumTitle()));
        if !title.trim().is_empty() {
            o["title"] = title.trim().into();
        }
        if !artist.trim().is_empty() {
            o["artist"] = artist.trim().into();
        }
        if !album.trim().is_empty() {
            o["album"] = album.trim().into();
        }
    }
    o
}

/// `media`: every session, the one Windows calls current marked. `media play|pause|next|previous`: sent to the
/// sessions it is meant for; `did` counts those that took it, `was` is the state before ("playing", "paused" or
/// "none" when nothing has a session), and `sessions` describes them as they were.
pub fn run(kind: Option<&str>) -> Result<Value, String> {
    let all = sessions()?;
    let was = if all.iter().any(|i| i.status == Status::Playing) { "playing" } else if all.is_empty() { "none" } else { "paused" };
    let Some(kind) = kind else {
        return Ok(json!({ "ok": true, "was": was, "sessions": all.iter().map(describe).collect::<Vec<_>>() }));
    };
    let kind = match kind {
        "play" => MediaKind::Play,
        "pause" => MediaKind::Pause,
        "next" => MediaKind::Next,
        "previous" => MediaKind::Previous,
        other => return Err(format!("usage: media [play|pause|next|previous] (not {other})")),
    };
    let states: Vec<(bool, bool)> = all.iter().map(|i| (i.status == Status::Playing, i.current)).collect();
    // The command goes out first; titles are asked for after it (an app can be slow to give them).
    let mut took: Vec<usize> = vec![];
    for n in media_targets(kind, &states) {
        let s = &all[n].session;
        let sent = match kind {
            MediaKind::Play => s.TryPlayAsync(),
            MediaKind::Pause => s.TryPauseAsync(),
            MediaKind::Next => s.TrySkipNextAsync(),
            MediaKind::Previous => s.TrySkipPreviousAsync(),
        };
        if sent.and_then(|a| a.join()).unwrap_or(false) {
            took.push(n);
        }
    }
    // Each session as it was when the command went out (its state is the one read before it).
    let described: Vec<Value> = all.iter().map(describe).collect();
    let to: Vec<Value> = took.iter().map(|&n| described[n].clone()).collect();
    Ok(json!({ "ok": true, "was": was, "did": took.len(), "to": to, "sessions": described }))
}
