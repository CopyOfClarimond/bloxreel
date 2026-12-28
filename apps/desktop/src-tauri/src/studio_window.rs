//! Roblox draws no 3D world while Studio's window is minimized: it is put back before filming, without taking the focus.

/// True when a Studio window is still minimized afterwards. Elsewhere we cannot tell: the frames are looked at (frames.ts).
#[tauri::command]
pub fn studio_restore() -> bool {
    #[cfg(windows)]
    return windows::restore();
    #[cfg(not(windows))]
    false
}

#[cfg(windows)]
mod windows {
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(cb: extern "system" fn(isize, isize) -> i32, param: isize) -> i32;
        fn GetWindowThreadProcessId(window: isize, pid: *mut u32) -> u32;
        fn IsWindowVisible(window: isize) -> i32;
        fn IsIconic(window: isize) -> i32;
        fn ShowWindow(window: isize, how: i32) -> i32;
    }
    const SW_SHOWNOACTIVATE: i32 = 4;

    struct Seen {
        studios: Vec<u32>,
        stuck: bool,
    }

    extern "system" fn each(window: isize, param: isize) -> i32 {
        // SAFETY: param is the &mut Seen of restore(), alive for the whole EnumWindows call, which calls us on this thread.
        unsafe {
            let seen = &mut *(param as *mut Seen);
            let mut pid = 0;
            GetWindowThreadProcessId(window, &mut pid);
            if seen.studios.contains(&pid) && IsWindowVisible(window) != 0 && IsIconic(window) != 0 {
                ShowWindow(window, SW_SHOWNOACTIVATE);
                seen.stuck |= IsIconic(window) != 0;
            }
        }
        1
    }

    pub fn restore() -> bool {
        let mut sys = sysinfo::System::new();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let studios = sys.processes().values().filter(|p| p.name().eq_ignore_ascii_case("RobloxStudioBeta.exe")).map(|p| p.pid().as_u32()).collect();
        let mut seen = Seen { studios, stuck: false };
        // SAFETY: a plain Win32 call; `seen` outlives it.
        unsafe { EnumWindows(each, &mut seen as *mut Seen as isize) };
        seen.stuck
    }
}
