"""Opt-in, one-request provider smoke check. No database and no business writes."""
import asyncio
import os
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from backend.agent import PROVIDER_TIMEOUT, parse_provider_plan, provider_payload


async def main():
    load_dotenv(Path(__file__).resolve().parents[2] / "backend" / ".env.local")
    if os.getenv("AGENT_MOCK","").lower()=="true":
        print("BLOCKED | MOCK_MODE | provider tidak dipanggil")
        return 2
    if not os.getenv("LLM_API_KEY") or not os.getenv("LLM_MODEL"):
        print("BLOCKED | CONFIG_MISSING | provider belum dikonfigurasi")
        return 2
    if input("Ketik UJI untuk satu panggilan provider: ").strip()!="UJI":
        print("BLOCKED | CANCELLED")
        return 2
    payload=provider_payload("Analisis stok. Gunakan inventory.",os.environ["LLM_MODEL"])
    try:
        async with httpx.AsyncClient(timeout=PROVIDER_TIMEOUT) as client:
            response=await client.post(os.getenv("LLM_BASE_URL","https://api.openai.com/v1").rstrip("/")+"/chat/completions",
                headers={"Authorization":"Bearer "+os.environ["LLM_API_KEY"]},json=payload)
    except httpx.TimeoutException:
        print("BLOCKED | TIMEOUT | provider tidak menyelesaikan panggilan")
        return 2
    except httpx.HTTPError:
        print("BLOCKED | NETWORK_ERROR | koneksi provider gagal")
        return 2
    if response.status_code==429:
        print("BLOCKED | RATE_LIMIT | provider membatasi permintaan")
        return 2
    if response.is_error:
        print("BLOCKED | PROVIDER_FAILURE | HTTP",response.status_code)
        return 2
    print("PASS | PROVIDER_CALLED | HTTP",response.status_code)
    try:
        if len(response.content)>16384:
            print("FAIL | RESPONSE_TOO_LARGE")
            return 1
        tools, diagnostic = parse_provider_plan(response.json())
    except ValueError:
        print("FAIL | INVALID_RESPONSE_JSON")
        return 1
    if diagnostic != "VALID_PLAN":
        print("FAIL |",diagnostic)
        return 1
    if "inventory" not in tools:
        print("FAIL | EXPECTED_INVENTORY_MISSING")
        return 1
    print("PASS | VALID_PLAN | inventory terpilih")
    return 0


if __name__=="__main__":
    try:
        raise SystemExit(asyncio.run(main()))
    except (KeyboardInterrupt,EOFError):
        raise SystemExit("BLOCKED | CANCELLED")
