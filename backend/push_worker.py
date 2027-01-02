"""Bounded serverless dispatch: no persistent background task and no LLM calls."""
import asyncio
import hmac
import json
import os
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import httpx
from fastapi import APIRouter, HTTPException, Request
if __package__:
    from .web_push import configuration, endpoint_url
else:
    from web_push import configuration, endpoint_url
router = APIRouter()
TITLES = {'stok': 'Stok Menipis', 'kedaluwarsa': 'Produk Mendekati Kedaluwarsa',
          'anomali': 'Anomali Inventaris Terdeteksi', 'draft_po': 'Purchase Order Baru',
          'briefing': 'Briefing Tersedia', 'mingguan': 'Laporan Mingguan Tersedia',
          'laporan': 'Laporan Tersedia', 'kegagalan': 'Proses Otomatis Gagal', 'test': 'Notifikasi Percobaan'}


def bounded(name, default, maximum):
    try:
        return max(1, min(int(os.getenv(name, str(default))), maximum))
    except ValueError:
        return default


def outcome(status, attempts, maximum, retry_after=None):
    delay = min(3600, 30 * 2 ** min(attempts, 7))
    if retry_after:
        try:
            delay = max(delay, int(retry_after))
        except (ValueError, TypeError):
            try:
                delay = max(delay, int((parsedate_to_datetime(retry_after) - datetime.now(timezone.utc)).total_seconds()))
            except (ValueError, TypeError, OverflowError):
                pass
    if 200 <= status < 300:
        return 'sent', '', 1, False
    if status in (404, 410):
        return 'failed', 'subscription_expired', 1, True
    transient = status in (0, 429) or status >= 500
    return ('retry' if transient and attempts < maximum else 'failed',
            'provider_unavailable' if transient else 'provider_rejected', min(86400, delay), False)


def send(subscription, settings):
    import requests
    from pywebpush import webpush, WebPushException
    endpoint_url(subscription['endpoint'], resolve=True)

    class NoRedirectSession(requests.Session):
        def request(self, method, url, **kwargs):
            kwargs['allow_redirects'] = False
            return super().request(method, url, **kwargs)

    payload = {'title': TITLES.get(subscription['kind'], 'StockPilot AI'),
               'body': 'Ada pembaruan penting. Buka StockPilot AI untuk melihat detail.',
               'device': subscription['device'], 'tag': 'stockpilot-' + str(subscription['notification_id']), 'url': '/notifikasi'}
    with NoRedirectSession() as session:
        session.trust_env = False
        try:
            response = webpush(subscription_info={'endpoint': subscription['endpoint'], 'keys': subscription['keys']},
                data=json.dumps(payload), vapid_private_key=settings['private'],
                vapid_claims={'sub': settings['subject']}, ttl=300, timeout=3, requests_session=session)
            return response.status_code, response.headers.get('Retry-After')
        except WebPushException as exc:
            # Never stringify provider errors: they may contain endpoint or keys.
            if exc.response is not None:
                return exc.response.status_code, exc.response.headers.get('Retry-After')
            raise ValueError('Invalid Web Push configuration') from None
        except requests.RequestException:
            return 0, None


async def dispatch(request):
    settings = configuration()
    if not settings:
        return {'processed': 0, 'enabled': False}
    key = os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')
    if not key:
        raise HTTPException(503, 'Dispatcher belum dikonfigurasi.')
    headers = {'apikey': key}
    if not key.startswith('sb_secret_'):
        headers['Authorization'] = 'Bearer ' + key

    async def rpc(name, args):
        response = await request.app.state.client.post('/rest/v1/rpc/' + name, headers=headers, json=args, timeout=4)
        if response.is_error:
            raise HTTPException(503, 'Antrean push belum tersedia.')
        return response.json() if response.content else None

    maximum, count, deadline = bounded('PUSH_MAX_ATTEMPTS', 5, 5), 0, time.monotonic() + 20
    # Claim one at a time so the execution budget does not strand a whole batch.
    for _ in range(bounded('PUSH_BATCH_SIZE', 25, 25)):
        if time.monotonic() >= deadline:
            break
        claimed = await rpc('push_claim', {'p_limit': 1, 'p_max': maximum})
        if not claimed:
            break
        job = claimed[0]
        args = {'p_id': job['id'], 'p_token': job['lease_token']}
        subscription = await rpc('push_prepare', args)
        if not subscription:
            continue
        try:
            status, after = await asyncio.wait_for(asyncio.to_thread(send, subscription, settings), timeout=8)
            state, error, delay, expired = outcome(status, job['attempts'], maximum, after)
        except (ValueError, KeyError, TypeError, ImportError):
            state, error, delay, expired = 'failed', 'invalid_configuration_or_subscription', 1, False
        except OSError:
            state, error, delay, expired = outcome(0, job['attempts'], maximum)
        await rpc('push_finish', args | {'p_status': state, 'p_error': error,
                                         'p_delay': delay, 'p_expired': expired})
        count += 1
    return {'processed': count, 'enabled': True}


@router.post('/api/v1/internal/push/dispatch')
async def dispatch_endpoint(request: Request):
    expected = os.getenv('PUSH_DISPATCH_SECRET', '')
    actual = request.headers.get('authorization', '')
    if len(expected) < 32 or not hmac.compare_digest(actual.encode(), ('Bearer ' + expected).encode()):
        raise HTTPException(401, 'Dispatcher tidak diizinkan.')
    return await dispatch(request)


if __name__ == '__main__':
    from pathlib import Path
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).with_name('.env.local'))
    secret = os.getenv('PUSH_DISPATCH_SECRET', '')
    if len(secret) < 32:
        raise SystemExit('Isi PUSH_DISPATCH_SECRET minimal 32 karakter.')
    with httpx.Client(timeout=55) as client:
        response = client.post('http://127.0.0.1:8001/api/v1/internal/push/dispatch',
                               headers={'Authorization': 'Bearer ' + secret})
        print('Dispatch:', response.status_code)
