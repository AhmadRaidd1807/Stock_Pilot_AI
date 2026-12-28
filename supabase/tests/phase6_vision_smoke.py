"""Opt-in vision test. Sends one user-selected image to the configured provider via local API."""
import getpass
import os
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from phase_4a0_acceptance_runner import Runner, config, safe_api_url, safe_public_key, safe_supabase_url


def main():
    settings=config()
    back=settings.get("SUPABASE_URL","").rstrip("/")
    front=settings.get("VITE_SUPABASE_URL","").rstrip("/")
    if back and front and back.lower()!=front.lower(): raise SystemExit("CONFIG_MISSING | project mismatch")
    base=back or front or input("Supabase HTTPS URL: ").strip().rstrip("/")
    key=settings.get("SUPABASE_ANON_KEY") or settings.get("VITE_SUPABASE_ANON_KEY") or getpass.getpass("Public API key: ").strip()
    api=(settings.get("VITE_API_URL") or "http://127.0.0.1:8000/api/v1").rstrip("/")
    if not safe_supabase_url(base) or not safe_public_key(key) or not safe_api_url(api): raise SystemExit("CONFIG_MISSING")
    runner=Runner(base,key,api)
    runner.sign_in("owner")
    token=runner.tokens.get("owner")
    if not token: raise SystemExit("CONFIG_MISSING | owner account unavailable")
    source=Path(input("Path gambar QA non-sensitif PNG/JPEG: ").strip().strip('"'))
    if not source.is_file() or source.stat().st_size>5*1024*1024: raise SystemExit("INVALID_EXTRACTION | file")
    data=source.read_bytes()
    mime="image/png" if data.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg" if data.startswith(b"\xff\xd8\xff") else None
    if not mime: raise SystemExit("INVALID_EXTRACTION | format")
    if input("Foto akan dikirim ke provider AI. Ketik UJI untuk melanjutkan: ").strip()!="UJI": raise SystemExit("BLOCKED | dibatalkan")
    req=Request(api+"/smart-inventory/extract-product",data=data,method="POST",headers={
        "Authorization":"Bearer "+token,"Content-Type":mime,"X-Image-Consent":"yes"})
    try:
        with urlopen(req,timeout=35) as response:
            import json
            body=json.loads(response.read(16385))
            if not isinstance(body,dict) or not {"name","barcode","missing_fields","warnings"}<=body.keys():
                raise SystemExit("INVALID_EXTRACTION")
            print("PROVIDER_CALLED | HTTP",response.status)
            print("VALID_EXTRACTION | struktur valid")
    except HTTPError as error:
        label={429:"RATE_LIMIT",503:"UNSUPPORTED_VISION",504:"TIMEOUT"}.get(error.code,"INVALID_EXTRACTION")
        print(label,"| HTTP",error.code)
        return 2
    except (OSError,ValueError):
        print("NETWORK_ERROR")
        return 2
    return 0

if __name__=="__main__":
    try: raise SystemExit(main())
    except (KeyboardInterrupt,EOFError): raise SystemExit("BLOCKED | dibatalkan")
