//! Background work that must never be felt (the update download, its
//! signature check and the copy kept on disk, updater.rs): the calling
//! thread drops to the lowest CPU and disk priority, and large writes go
//! out in small pieces with pauses between them.

use std::io::Write;
use std::path::Path;
use std::time::Duration;

/// One piece of a throttled write.
const WRITE_CHUNK: usize = 1024 * 1024;
/// Pause after each piece: at most ~100 MB/s, so a game's or another app's
/// disk reads never wait behind ours.
const WRITE_PAUSE: Duration = Duration::from_millis(10);

/// The current thread runs at background priority from now on: Windows
/// background mode (low CPU, disk and memory priority), Linux nice 19 and
/// the idle I/O class, macOS the background QoS class (throttled CPU and
/// disk). Best effort: a refusal leaves the thread as it was.
pub fn lower_current_thread() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN,
        };
        // SAFETY: the pseudo handle of the calling thread.
        unsafe {
            SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
        }
    }
    #[cfg(target_os = "linux")]
    {
        const IOPRIO_WHO_PROCESS: libc::c_long = 1;
        const IOPRIO_CLASS_IDLE: libc::c_long = 3;
        const IOPRIO_CLASS_SHIFT: libc::c_long = 13;
        // SAFETY: plain syscalls on the calling thread (tid 0 / gettid).
        unsafe {
            let tid = libc::syscall(libc::SYS_gettid);
            if let Ok(tid) = libc::id_t::try_from(tid) {
                libc::setpriority(libc::PRIO_PROCESS, tid, 19);
            }
            libc::syscall(
                libc::SYS_ioprio_set,
                IOPRIO_WHO_PROCESS,
                0,
                IOPRIO_CLASS_IDLE << IOPRIO_CLASS_SHIFT,
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        // SAFETY: changes only the calling thread's QoS class.
        unsafe {
            libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_BACKGROUND, 0);
        }
    }
}

/// Writes `bytes` to `path` in pieces with pauses between them.
pub fn write_throttled(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    write_chunks(path, bytes, WRITE_CHUNK, WRITE_PAUSE)
}

fn write_chunks(path: &Path, bytes: &[u8], chunk: usize, pause: Duration) -> std::io::Result<()> {
    let mut file = std::fs::File::create(path)?;
    for piece in bytes.chunks(chunk.max(1)) {
        file.write_all(piece)?;
        std::thread::sleep(pause);
    }
    file.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_throttled_write_writes_everything() {
        let dir = std::env::temp_dir().join(format!("handoff-throttle-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("bytes.bin");
        let bytes: Vec<u8> = (0..10_000u32).map(|n| (n % 251) as u8).collect();
        write_chunks(&path, &bytes, 333, Duration::ZERO).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        write_chunks(&path, &[], 333, Duration::ZERO).unwrap();
        assert!(std::fs::read(&path).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lowering_the_priority_keeps_the_thread_working() {
        let answer = std::thread::spawn(|| {
            lower_current_thread();
            21 * 2
        })
        .join()
        .unwrap();
        assert_eq!(answer, 42);
    }
}
