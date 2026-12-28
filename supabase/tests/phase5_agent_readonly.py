"""Opt-in Phase 5 acceptance. Ephemeral analysis, zero provider calls."""
import getpass
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import urlparse
from phase_4a0_acceptance_runner import Runner, config, safe_api_url, safe_public_key, safe_supabase_url


def ephemeral(api, token):
    headers = {"Content-Type":"application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(api+"/agent/runs",headers=headers,method="POST",data=json.dumps({
        "instruction":"Analisis persediaan dan kualitas data forecasting",
        "days":14,"persist":False,"use_provider":False,
    }).encode())
    try:
        with urlopen(req,timeout=50) as res:
            payload = res.read(262145)
            return res.status, json.loads(payload) if len(payload)<=262144 else None
    except HTTPError as error:
        return error.code,None
    except (OSError, ValueError):
        return 0,None


def main():
    settings=config()
    back=settings.get("SUPABASE_URL","").rstrip("/")
    front=settings.get("VITE_SUPABASE_URL","").rstrip("/")
    if back and front and back!=front:
        raise SystemExit("BLOCKED | target backend dan frontend berbeda")
    base=back or front or input("Supabase HTTPS URL: ").strip().rstrip("/")
    api=(settings.get("VITE_API_URL") or "http://127.0.0.1:8000/api/v1").rstrip("/")
    key=settings.get("SUPABASE_ANON_KEY") or settings.get("VITE_SUPABASE_ANON_KEY") or getpass.getpass("Public API key: ").strip()
    if not safe_supabase_url(base) or not safe_api_url(api) or not safe_public_key(key):
        raise SystemExit("BLOCKED | konfigurasi HTTPS Supabase, API lokal atau public key tidak valid")
    print("Target",urlparse(base).hostname,"| Analisis tanpa persist atau provider.")
    if input("Ketik UJI untuk melanjutkan dengan akun QA yang disetujui: ").strip() != "UJI":
        raise SystemExit("BLOCKED | pengujian dibatalkan")
    runner=Runner(base,key,api)
    count={"PASS":0,"FAIL":0,"BLOCKED":0}

    def record(role,label,status,expected,unavailable=False):
        state="PASS" if expected else "BLOCKED" if unavailable or status in (0,429,500,502,503,504) else "FAIL"
        count[state]+=1
        print(state,"|",role,"|",label,"| HTTP",status)
    for role in ("owner","admin","staf"):
        runner.sign_in(role)
        token=runner.tokens.get(role)
        if not token:
            count["BLOCKED"]+=2
            print("BLOCKED |",role,"| riwayat dan analisis | akun belum tervalidasi")
            continue
        status,history=runner.request(token,"/agent/runs",api=True)
        expected=(status==403 if role=="staf" else status==200 and isinstance(history,dict) and isinstance(history.get("runs"),list))
        record(role,"riwayat",status,expected)
        status,run=ephemeral(api,token)
        result=run.get("result") if isinstance(run,dict) else None
        expected=(status==403 if role=="staf" else status==201 and isinstance(result,dict)
            and run.get("status")=="completed" and result.get("preview_available") is False
            and bool(result.get("plan")) and all(row.get("forecast_daily") is None for row in result.get("findings",[])))
        unavailable=role!="staf" and isinstance(run,dict) and run.get("status")=="failed"
        record(role,"analisis tanpa penyimpanan",status,expected,unavailable)
    status,_=runner.request(None,"/agent/runs",api=True)
    record("anon","riwayat",status,status==401)
    status,_=ephemeral(api,None)
    record("anon","analisis",status,status==401)
    print("Ringkasan",count)
    return 1 if count["FAIL"] else 2 if count["BLOCKED"] else 0


if __name__=="__main__":
    try:
        raise SystemExit(main())
    except (EOFError,KeyboardInterrupt):
        raise SystemExit("BLOCKED | pengujian dibatalkan")
