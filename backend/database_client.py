"""Server-only PostgREST gate. Never attach this hook to the external LLM client."""
import os
import httpx
from fastapi import HTTPException


def gate_hook(base_url):
    origin = httpx.URL(base_url)
    async def authenticate(request):
        if (request.url.scheme, request.url.host, request.url.port) != (origin.scheme, origin.host, origin.port):
            raise HTTPException(503, 'Client Supabase menolak tujuan di luar origin yang dikonfigurasi.')
        request.headers.pop('x-stockpilot-backend', None)
        if request.url.path.startswith('/rest/v1/'):
            # Preserve the existing gate's approved internal service_role path, not user routes.
            service = os.getenv('SUPABASE_SERVICE_ROLE_KEY', '')
            if service and request.headers.get('apikey') == service and (
                service.startswith('sb_secret_') or request.headers.get('Authorization') == 'Bearer ' + service
            ):
                return
            secret = os.getenv('SUPABASE_BACKEND_GATE_SECRET', '')
            if not secret or len(secret)>4096 or any(ord(c)<33 or ord(c)>126 for c in secret):
                raise HTTPException(503, 'Konfigurasi backend gate belum valid. Hubungi pengelola untuk SUPABASE_BACKEND_GATE_SECRET.')
            request.headers['x-stockpilot-backend'] = secret
    return authenticate
