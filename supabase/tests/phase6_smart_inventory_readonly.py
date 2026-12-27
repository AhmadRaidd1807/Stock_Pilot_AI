"""Interactive read-only smart inventory checks. Does not mutate business data."""
import getpass
from datetime import datetime, timedelta, timezone
from uuid import UUID
from urllib.parse import quote
from phase_4a0_acceptance_runner import Runner, config, safe_api_url, safe_public_key, safe_supabase_url


def main():
    settings=config()
    back=settings.get("SUPABASE_URL","").rstrip("/")
    front=settings.get("VITE_SUPABASE_URL","").rstrip("/")
    if back and front and back.lower()!=front.lower(): raise SystemExit("BLOCKED | URL berbeda")
    base=back or front or input("Supabase HTTPS URL: ").strip().rstrip("/")
    api=(settings.get("VITE_API_URL") or "http://127.0.0.1:8000/api/v1").rstrip("/")
    key=settings.get("SUPABASE_ANON_KEY") or settings.get("VITE_SUPABASE_ANON_KEY") or getpass.getpass("Public API key: ").strip()
    if not safe_supabase_url(base) or not safe_public_key(key) or not safe_api_url(api):
        raise SystemExit("BLOCKED | konfigurasi tidak valid")
    if input("Ketik UJI untuk pemeriksaan read-only dengan akun QA: ").strip()!="UJI":
        raise SystemExit("BLOCKED | dibatalkan")
    runner=Runner(base,key,api)
    code=input("Identifier produk QA yang sudah tersedia: ").strip()
    counts={"PASS":0,"FAIL":0,"BLOCKED":0}
    def check(role,label,response,predicate):
        status,body=response
        try: passed=predicate(status,body)
        except (TypeError,KeyError,ValueError): passed=False
        state="PASS" if passed else "BLOCKED" if status in (0,401,429,500,502,503,504) else "FAIL"
        counts[state]+=1
        print(state,"|",role,"|",label,"| HTTP",status)
    for role in ("owner","admin","staf"):
        runner.sign_in(role)
        token=runner.tokens.get(role)
        if not token:
            counts["BLOCKED"]+=6
            print("BLOCKED |",role,"| akun tidak tervalidasi")
            continue
        lookup=runner.request(token,"/product-identifiers/lookup?code="+quote(code,safe=""),api=True)
        check(role,"lookup",lookup,lambda status,body:status==200 and isinstance(body,dict) and bool(body.get("id")) and "buy_price" not in body)
        product=lookup[1].get("id") if lookup[0]==200 and isinstance(lookup[1],dict) else None
        if product:
            def valid_fefo(status,body):
                if status!=200 or not isinstance(body,dict) or not isinstance(body.get("batch"),dict): return False
                batch=body["batch"]
                UUID(str(batch["id"]))
                return batch["product_id"]==product and isinstance(batch["qty"],int) and not isinstance(batch["qty"],bool) and batch["qty"]>0 and datetime.fromisoformat(batch["expiry_date"]).date()>=datetime.now(timezone(timedelta(hours=7))).date()
            fefo=runner.request(token,"/smart-inventory/fefo?product_id="+quote(str(product),safe=""),api=True)
            if fefo[0]==200 and isinstance(fefo[1],dict) and fefo[1].get("batch") is None:
                counts["BLOCKED"]+=1; print("BLOCKED |",role,"| FEFO | fixture batch layak tidak tersedia")
            else: check(role,"FEFO",fefo,valid_fefo)
        else:
            counts["BLOCKED"]+=1
            print("BLOCKED |",role,"| FEFO | produk tidak tersedia")
        check(role,"features",runner.request(token,"/smart-inventory/features",api=True),
              lambda status,body:status==200 and body["retail_barcode"]["backend"]=="disabled" and body["atomic_stock_opname"]["backend"]=="disabled")
        check(role,"alerts",runner.request(token,"/smart-inventory/alerts",api=True),
              lambda status,body:status==200 and isinstance(body.get("products"),int) and body.get("missing_retail_barcode_products") is None
              and "revenue" not in body and "value" not in body and (role!="staf" or "outstanding_purchase_orders" not in body))
        check(role,"identifier kosong",runner.request(token,"/product-identifiers/lookup?code=",api=True),lambda status,body:status==422)
        check(role,"identifier tidak dikenal",runner.request(token,"/product-identifiers/lookup?code=__stockpilot_missing_qa_6f83b1__",api=True),lambda status,body:status==404)
    for label,path in (("lookup","/product-identifiers/lookup?code=qa"),("FEFO","/smart-inventory/fefo?product_id=00000000-0000-4000-8000-000000000001")):
        status,body=runner.request(None,path,api=True)
        state="PASS" if status==401 else "FAIL"
        counts[state]+=1
        print(state,"| anon |",label,"| HTTP",status)
    for label in ("features","alerts"):
        status,_=runner.request(None,"/smart-inventory/"+label,api=True)
        state="PASS" if status==401 else "FAIL"
        counts[state]+=1
        print(state,"| anon |",label,"| HTTP",status)
    print("Ringkasan",counts)
    return 1 if counts["FAIL"] else 2 if counts["BLOCKED"] else 0

if __name__=="__main__":
    try: raise SystemExit(main())
    except (EOFError,KeyboardInterrupt): raise SystemExit("BLOCKED | dibatalkan")
