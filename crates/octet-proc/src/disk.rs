//! Ordering what was written to a file before what is written after it, on
//! Apple platforms, without forcing the drive's cache.
//!
//! On macOS `fsync` hands the data to the drive but does not order it, and
//! `F_FULLFSYNC` (what the standard library's `sync_data` and `sync_all` use)
//! also empties the drive's cache, which takes milliseconds.
//! `F_BARRIERFSYNC` is Apple's middle ground: the data reaches the drive
//! before anything written later, so an Octet or system crash cannot lose it
//! or reorder it, though a power cut can still lose what the cache held.

use std::{io, os::fd::AsFd, os::fd::AsRawFd};

/// Makes what was written to `file` durable up to an ordering barrier
/// (`fcntl(F_BARRIERFSYNC)`). A file system that has no barrier gets a full
/// flush (`F_FULLFSYNC`) instead, as the standard library would give it. It
/// blocks: call it off the async threads.
///
/// # Errors
///
/// Fails if the barrier, or the full flush in its place, fails.
pub fn barrier_sync(file: impl AsFd) -> io::Result<()> {
    let fd = file.as_fd();
    // SAFETY: `fd` is borrowed from a live descriptor for the whole call,
    // and `F_BARRIERFSYNC` takes no argument and touches no memory of ours.
    if unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_BARRIERFSYNC) } != -1 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    match error.raw_os_error() {
        // No barrier on this file system: the full flush still works.
        Some(libc::ENOTSUP | libc::ENOTTY | libc::EINVAL) => {
            // SAFETY: as above, for `F_FULLFSYNC`.
            if unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_FULLFSYNC) } == -1 {
                Err(io::Error::last_os_error())
            } else {
                Ok(())
            }
        }
        _ => Err(error),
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
}
