"""Windows stand-in for the Unix-only `pwd` module (SearXNG imports it in valkeydb.py,
only used for an error log line when a Valkey DB is configured — we don't use Valkey)."""
import getpass
from types import SimpleNamespace


def getpwuid(_uid=0):
    return SimpleNamespace(pw_name=getpass.getuser(), pw_uid=0)
