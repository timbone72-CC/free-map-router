"""Linux host-local advisory guard for cooperating FRN release executions."""
import fcntl
import os
import pwd
import stat
from contextlib import contextmanager


class ReleaseLockError(RuntimeError):
    """Release must stop without changing Cloud state."""


@contextmanager
def _locked_home(home):
    uid = os.geteuid()
    home_fd = directory_fd = lock_fd = None
    try:
        try:
            home_fd = os.open(home, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            info = os.fstat(home_fd)
            if info.st_uid != uid or info.st_mode & 0o022:
                raise ReleaseLockError('Unsafe release lock home')
            try:
                os.mkdir('.frn-release-lock', mode=0o700, dir_fd=home_fd)
            except FileExistsError:
                pass
            directory_fd = os.open('.frn-release-lock',
                                   os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                                   dir_fd=home_fd)
            info = os.fstat(directory_fd)
            if info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o700:
                raise ReleaseLockError('Unsafe release lock directory')
            lock_fd = os.open('cloud-run.lock',
                              os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK,
                              mode=0o600, dir_fd=directory_fd)
            info = os.fstat(lock_fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != uid or
                    stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
                raise ReleaseLockError('Unsafe release lock file')
            fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ReleaseLockError('Another FRN release is running') from exc
        except OSError as exc:
            raise ReleaseLockError('Cannot safely acquire FRN release lock') from exc
        yield
    finally:
        for fd in (lock_fd, directory_fd, home_fd):
            if fd is not None:
                os.close(fd)


def release_lock():
    """Hold across preflight, mutations, verification and authorized recovery.

    Use on the designated laptop under one OS account. Never unlink the lock
    file. This guard does not constrain other users, hosts or Cloud API clients.
    """
    return _locked_home(pwd.getpwuid(os.geteuid()).pw_dir)
