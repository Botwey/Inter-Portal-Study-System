#!/usr/bin/env python
"""VirtualBox API setup wrapper.

This script is a lightweight wrapper around the real VirtualBox Python API
binding installer located inside the bundled `vboxapi` package directory.

It forces the package path to include the local `vboxapi` directory so that
invoking `python vboxapisetup.py` works even when the current working
directory is not the script directory.
"""

from __future__ import annotations

import os
import sys


def main() -> int:
    script_dir = os.path.dirname(os.path.abspath(__file__))
    vboxapi_dir = os.path.join(script_dir, 'vboxapi')

    if vboxapi_dir not in sys.path:
        sys.path.insert(0, vboxapi_dir)

    try:
        import setup
    except ImportError as error:
        print(
            'VBox Python API binding sources not found:',
            error,
            file=sys.stderr,
        )
        return 1

    if not hasattr(setup, 'main'):
        print(
            'VBox API binding setup module does not expose a main() function.',
            file=sys.stderr,
        )
        return 1

    return setup.main()


if __name__ == '__main__':
    sys.exit(main())
