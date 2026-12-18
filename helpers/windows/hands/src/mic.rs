// `mic`: the other apps recording from a microphone right now (a Discord or game voice chat, a meeting in a browser).
// While one is, what's said near the computer is most likely said to people, not to Engine, so the sidecar's
// continuous listening waits to be called by name (sidekick.mjs callGuard). Windows keeps a list of who has a
// recording session open on each microphone (the same list the taskbar's microphone icon reads).
use crate::logic::mic_passthrough;
use crate::win::{is_engine, proc_names};
use windows::core::Interface;
use windows::Win32::Foundation::S_OK;
use windows::Win32::Media::Audio::{eCapture, AudioSessionStateActive, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

/// (app name, program file name) of every app with a running recording session, Engine and sound boxes left out.
pub fn users() -> Result<Vec<(String, String)>, String> {
    let err = |e: windows::core::Error| e.message().to_string();
    let mut found: Vec<(String, String)> = vec![];
    unsafe {
        let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(err)?;
        let devices = en.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE).map_err(err)?;
        for i in 0..devices.GetCount().unwrap_or(0) {
            let Ok(device) = devices.Item(i) else { continue };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sessions) = manager.GetSessionEnumerator() else { continue };
            for j in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(session) = sessions.GetSession(j) else { continue };
                if session.GetState() != Ok(AudioSessionStateActive) {
                    continue;
                }
                let Ok(session) = session.cast::<IAudioSessionControl2>() else { continue };
                // S_OK: Windows' own sounds session, not an app.
                if session.IsSystemSoundsSession() == S_OK {
                    continue;
                }
                let pid = session.GetProcessId().unwrap_or(0);
                if pid == 0 {
                    continue;
                }
                let (app, exe) = proc_names(pid);
                if exe.is_empty() || is_engine(pid, &exe) || mic_passthrough(&exe) || found.iter().any(|f| f.1.eq_ignore_ascii_case(&exe)) {
                    continue;
                }
                found.push((app, exe));
            }
        }
    }
    Ok(found)
}
