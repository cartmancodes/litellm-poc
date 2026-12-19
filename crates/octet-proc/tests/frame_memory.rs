//! Large frames, read one after another, must not each grow a buffer of
//! their size afresh: not the frame buffer, and not the buffer a parser
//! decodes an escaped string into. macOS keeps a freed block of 8 MiB or
//! more cached and dirty rather than reuse it, so a session that read 64 big
//! tool outputs held about 400 MB it no longer used. The test counts the
//! process's large growths with an allocator of its own, so it lives in a
//! test binary of its own.
use octet_proc::{Process, ProcessConfig};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    time::Duration,
};
use tokio::time::timeout;

/// The size from which a buffer's growth counts: a buffer grows by doubling,
/// so one grown to hold a 6 MiB frame passed it on its way.
const GROWN: usize = 1024 * 1024;
/// The size from which a fresh allocation counts: a frame buffer's capacity
/// once it holds a 6 MiB frame (8 MiB), and not a copy of the frame itself.
const LARGE: usize = 7 * 1024 * 1024;

/// Counts, while counting, allocations of [`LARGE`] or more and growths to
/// [`GROWN`] or more.
struct Counting;

static COUNTING: AtomicBool = AtomicBool::new(false);
static LARGE_ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

fn note(size: usize, from: usize) {
    if size >= from && COUNTING.load(Ordering::Relaxed) {
        LARGE_ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
    }
}

// SAFETY: every call goes straight to the system allocator; counting has no
// effect on the memory returned.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(layout.size(), LARGE);
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        note(layout.size(), LARGE);
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if new_size > layout.size() {
            note(new_size, GROWN);
        }
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// How many 6 MiB frames the child writes.
const FRAMES: usize = 16;
/// Each frame's string as written, escapes and all, like the Codex fake's
/// `bigtool-escaped` output.
const OUTPUT: usize = 6 * 1024 * 1024;
/// One line of that string as written: twelve letters, then an escaped
/// newline and an escaped quote, which a parser must copy out to decode.
const LINE: &str = r#"xxxxxxxxxxxx\n\""#;
/// The same line decoded.
const DECODED: &str = "xxxxxxxxxxxx\n\"";

#[tokio::test]
async fn reading_many_large_frames_does_not_grow_a_new_buffer_for_each() {
    // Command output is mostly lines and often quotes: escaped strings, which
    // a parser decodes into a buffer of their own size.
    let script = format!(
        r#"i=0; while [ $i -lt {FRAMES} ]; do printf '{{"o":"'; \
         yes '{LINE}' | tr -d '\n' | head -c {OUTPUT}; printf '"}}\n'; i=$((i+1)); done"#
    );
    let decoded = OUTPUT / LINE.len() * DECODED.len();
    let mut process = Process::spawn(&ProcessConfig {
        executable: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        env: Vec::new(),
        env_remove: Vec::new(),
        cwd: None,
        max_frame_bytes: 8 * 1024 * 1024,
        queue_bytes: 16 * 1024 * 1024,
        stderr_bytes: 512,
        shutdown_grace: Duration::from_millis(80),
        term_grace: Duration::from_millis(150),
    })
    .expect("sh starts");
    for frame in 0..FRAMES {
        let value = timeout(Duration::from_secs(20), process.next_frame())
            .await
            .expect("a frame in time")
            .expect("a valid frame")
            .expect("a frame, not the end");
        let text = value["o"].as_str().expect("a string");
        assert_eq!(text.len(), decoded, "{frame}");
        assert!(text.starts_with(DECODED), "{frame}");
        // The first frame grows the buffers the session keeps.
        COUNTING.store(true, Ordering::Relaxed);
    }
    COUNTING.store(false, Ordering::Relaxed);
    let _ = process.shutdown().await;
    let large = LARGE_ALLOCATIONS.load(Ordering::Relaxed);
    assert_eq!(
        large, 0,
        "frames after the first grew {large} buffers to {GROWN} bytes or more"
    );
}
