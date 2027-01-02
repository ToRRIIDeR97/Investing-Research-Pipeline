"""Limits the parsers put on themselves before they open an untrusted file."""

MAX_MEMORY = 4 * 1024 * 1024 * 1024


def cap_memory(limit=MAX_MEMORY):
    """A small PDF can unpack to many gigabytes. Past the cap Python raises MemoryError. macOS doesn't enforce it."""
    try:
        import resource

        _, hard = resource.getrlimit(resource.RLIMIT_AS)
        value = limit if hard == resource.RLIM_INFINITY else min(limit, hard)
        resource.setrlimit(resource.RLIMIT_AS, (value, hard))
    except (ImportError, ValueError, OSError):
        pass
