"""Set (or show) the browser CORS rules on the upload bucket.

Run from backend/ (so the settings read .env) with PYTHONPATH=. :
    PYTHONPATH=. python scripts/set_bucket_cors.py --show
    PYTHONPATH=. python scripts/set_bucket_cors.py --origin https://synapsed-web.vercel.app
Add --dev to also allow http://localhost:5173.
"""

import argparse

from app.core import storage
from app.core.config import get_settings


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--origin", action="append", default=[], help="a site allowed to upload (repeat for several)")
    parser.add_argument("--dev", action="store_true", help="also allow the local dev server")
    parser.add_argument("--show", action="store_true", help="print the current rules and change nothing")
    args = parser.parse_args()

    if args.show:
        print(storage._client().get_bucket_cors(Bucket=get_settings().neon_storage_bucket)["CORSRules"])
        return
    origins = args.origin + ["http://localhost:5173"] * args.dev
    print(storage.apply_cors(origins))


if __name__ == "__main__":
    main()
