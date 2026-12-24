//! Ordering what was written to a file before what is written after it, on
//! Apple platforms, without forcing the drive's cache.
//!
//! On macOS `fsync` hands the data to the drive but does not order it, and
//! `F_FULLFSYNC` (what the standard library's `sync_data` and `sync_all` use)
//! also empties the drive's cache, which takes milliseconds.
//! `F_BARRIERFSYNC` is Apple's middle ground: the data reaches the drive
//! before anything written later, so an Octet or system crash cannot lose it
//! or reorder it, though a power cut can still lose what the cache held.

use std::{io, os::fd::AsFd, os::fd::AsRawFd, os::fd::BorrowedFd};

/// Makes what was written to `file` durable up to an ordering barrier
/// (`fcntl(F_BARRIERFSYNC)`). When the barrier fails for any reason (a file
/// system that has none, or a volume that refuses it), the file gets a full
/// flush (`F_FULLFSYNC`) instead, as the standard library would give it, so
/// this never fails where `sync_data` would have worked. A call interrupted
/// by a signal is made again. It blocks: call it off the async threads.
///
/// # Errors
///
/// Fails if the barrier fails and the full flush in its place fails too,
/// with the full flush's error.
pub fn barrier_sync(file: impl AsFd) -> io::Result<()> {
    let fd = file.as_fd();
    sync_with(
        || fcntl(fd, libc::F_BARRIERFSYNC),
        || fcntl(fd, libc::F_FULLFSYNC),
    )
}

/// The barrier, then, when it fails for any reason, the full flush in its
/// place and that flush's answer. Each is made again while it is
/// interrupted (`EINTR`), as the standard library's `sync_data` is.
fn sync_with(
    barrier: impl FnMut() -> io::Result<()>,
    full: impl FnMut() -> io::Result<()>,
) -> io::Result<()> {
    retrying(barrier).or_else(|_| retrying(full))
}

/// `call`, made again while it fails with `EINTR`.
fn retrying(mut call: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    loop {
        match call() {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            answer => return answer,
        }
    }
}

/// `fcntl(fd, command)` for a command that takes no argument.
fn fcntl(fd: BorrowedFd<'_>, command: libc::c_int) -> io::Result<()> {
    // SAFETY: `fd` is borrowed from a live descriptor for the whole call,
    // and the commands passed here (`F_BARRIERFSYNC`, `F_FULLFSYNC`) take no
    // argument and touch no memory of ours.
    if unsafe { libc::fcntl(fd.as_raw_fd(), command) } == -1 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn a_file_and_its_directory_take_the_barrier() {
        let temp = octet_testkit::TempDir::new("octet-proc-barrier");
        std::fs::create_dir_all(temp.path()).unwrap();
        let path = temp.path().join("record");
        let mut file = std::fs::File::create(&path).unwrap();
        file.write_all(b"one\n").unwrap();
        barrier_sync(&file).unwrap();
        barrier_sync(std::fs::File::open(temp.path()).unwrap()).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"one\n");
    }

    #[test]
    fn a_descriptor_that_cannot_sync_is_an_error() {
        let (reader, _writer) = std::io::pipe().unwrap();
        assert!(barrier_sync(&reader).is_err());
    }

    /// A call that answers each of `answers` in turn, as an `errno` or
    /// success (`None`), and counts how often it was made.
    fn answering(
        answers: &[Option<i32>],
        calls: &std::cell::Cell<usize>,
    ) -> impl FnMut() -> io::Result<()> {
        let answers = answers.to_vec();
        move || {
            let answer = answers[calls.get()];
            calls.set(calls.get() + 1);
            answer.map_or(Ok(()), |errno| Err(io::Error::from_raw_os_error(errno)))
        }
    }

    #[test]
    fn an_interrupted_barrier_is_asked_again() {
        let (barriers, fulls) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
        sync_with(
            answering(&[Some(libc::EINTR), Some(libc::EINTR), None], &barriers),
            answering(&[], &fulls),
        )
        .unwrap();
        assert_eq!((barriers.get(), fulls.get()), (3, 0));
    }

    #[test]
    fn a_barrier_that_fails_for_any_reason_gets_the_full_flush() {
        for errno in [libc::EIO, libc::ENOTSUP, libc::EBADF, libc::ENOSPC] {
            let (barriers, fulls) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
            sync_with(
                answering(&[Some(errno)], &barriers),
                answering(&[None], &fulls),
            )
            .unwrap_or_else(|error| panic!("errno {errno}: {error}"));
            assert_eq!((barriers.get(), fulls.get()), (1, 1), "errno {errno}");
        }
    }

    #[test]
    fn the_full_flush_in_its_place_is_asked_again_and_its_error_is_the_answer() {
        let (barriers, fulls) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
        let error = sync_with(
            answering(&[Some(libc::EIO)], &barriers),
            answering(&[Some(libc::EINTR), Some(libc::ENOSPC)], &fulls),
        )
        .unwrap_err();
        assert_eq!(error.raw_os_error(), Some(libc::ENOSPC));
        assert_eq!((barriers.get(), fulls.get()), (1, 2));
    }
}
