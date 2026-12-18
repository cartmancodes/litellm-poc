//! Large frames, read one after another, must not each take a fresh
//! allocation of a frame buffer's size. macOS keeps such a freed block (8 MiB
//! and more) cached and dirty rather than reuse it, so a session that read 64
//! big tool outputs held about 400 MB it no longer used. The test counts the
//! process's large allocations with an allocator of its own, so it lives in a
//! test binary of its own.
use octet_proc::{Process, ProcessConfig};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    time::Duration,
};
use tokio::time::timeout;

/// The size from which an allocation counts as large: the frame buffer's
/// capacity once it holds a 6 MiB frame (8 MiB), and not the frame itself.
const LARGE: usize = 7 * 1024 * 1024;

/// Counts allocations and reallocations to [`LARGE`] or more while counting.
struct Counting;

static COUNTING: AtomicBool = AtomicBool::new(false);
static LARGE_ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

fn note(size: usize) {
    if size >= LARGE && COUNTING.load(Ordering::Relaxed) {
        LARGE_ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
    }
}

// SAFETY: every call goes straight to the system allocator; counting has no
// effect on the memory returned.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(layout.size());
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        note(layout.size());
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if new_size > layout.size() {
            note(new_size);
        }
        // SAFETY: the caller's contract is passed on unchanged.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// How many 6 MiB frames the child writes.
const FRAMES: usize = 16;
/// Each frame's string, like the Codex fake's `bigtool` output.
const OUTPUT: usize = 6 * 1024 * 1024;

#[tokio::test]
async fn reading_many_large_frames_does_not_grow_a_new_buffer_for_each() {
    let script = format!(
        "i=0; while [ $i -lt {FRAMES} ]; do printf '{{\"o\":\"'; \
         head -c {OUTPUT} /dev/zero | tr '\\0' x; printf '\"}}\\n'; i=$((i+1)); done"
    );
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
    COUNTING.store(true, Ordering::Relaxed);
    for frame in 0..FRAMES {
        let value = timeout(Duration::from_secs(20), process.next_frame())
            .await
            .expect("a frame in time")
            .expect("a valid frame")
            .expect("a frame, not the end");
        assert_eq!(value["o"].as_str().map(str::len), Some(OUTPUT), "{frame}");
    }
    COUNTING.store(false, Ordering::Relaxed);
    let _ = process.shutdown().await;
    let large = LARGE_ALLOCATIONS.load(Ordering::Relaxed);
    // One buffer grown once, perhaps with one more step; never one per frame.
    assert!(
        large <= 2,
        "{large} allocations of {LARGE} bytes or more for {FRAMES} frames"
    );
}
