"""
Imported by every test that loads the collector: from then on this process can reach only this computer. On 2027-01-02 a
whole-run test asked the real Craigslist for pages, because a new list of areas wasn't emptied in it. A test that forgets
one now fails at once instead.
"""
import socket

HERE = ("127.0.0.1", "localhost", "::1", "", None)
_real = socket.getaddrinfo


def _only_here(host, *a, **k):
    name = host.decode() if isinstance(host, bytes) else host
    if name not in HERE:
        raise AssertionError(f"a test tried to reach {name}")
    return _real(host, *a, **k)


socket.getaddrinfo = _only_here
