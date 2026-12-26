"""Safety gate for HTTP tests. The caller, not automation, must verify both project refs."""
import getpass
import os
import re
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
MARKER = '[STAGING-CONCURRENCY]'


def project_ref(value):
    if not re.fullmatch(r'[a-z0-9]{20}', value):
        raise ValueError('Project ref must be 20 lowercase letters/digits.')
    return value


def configured_ref():
    staging = project_ref(input('Verified STAGING project ref: ').strip())
    production = project_ref(input('Verified PRIMARY project ref (must be different): ').strip())
    if staging == production:
        raise ValueError('Staging and primary project references must differ.')
    print('The test will COMMIT changes to fixtures on:', staging)
    if input('Type the STAGING project ref again to continue: ').strip() != staging:
        raise ValueError('Confirmation does not match.')
    return staging


@contextmanager
def testing_backend():
    staging = configured_ref()
    key = getpass.getpass('STAGING publishable/anon key: ').strip()
    if not key or key.startswith(('sb_secret_', 'service_role')):
        raise ValueError('Use only the staging publishable or anon key.')
    # Reject legacy JWT service keys by inspecting their untrusted role claim.
    if key.count('.') == 2:
        import base64
        import json
        try:
            payload = key.split('.')[1]
            role = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4))).get('role')
        except Exception as exc:
            raise ValueError('Invalid legacy key.') from exc
        if role != 'anon':
            raise ValueError('Legacy key must have anon role.')
    elif not key.startswith('sb_publishable_'):
        raise ValueError('Expected a publishable key or legacy anon key.')
    email = input('STAGING Owner email: ').strip()
    password = getpass.getpass('STAGING Owner password: ')
    url = f'https://{staging}.supabase.co'
    with httpx.Client(timeout=20, trust_env=False, follow_redirects=False) as auth:
        response = auth.post(url + '/auth/v1/token?grant_type=password', headers={'apikey': key},
                             json={'email': email, 'password': password})
        if response.status_code != 200:
            raise RuntimeError('Staging authentication failed; do not reuse primary credentials.')
        session = response.json()
        token = session['access_token']
        uid = session['user']['id']
    password = ''
    # Do not inherit user environment or load the main .env.local.
    child_env = {k: os.environ[k] for k in ('SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP') if k in os.environ}
    child_env.update({'SUPABASE_URL': url, 'SUPABASE_ANON_KEY': key, 'SUPABASE_SERVICE_ROLE_KEY': '',
                      'STOCKPILOT_DISABLE_DOTENV': '1', 'PYTHONUTF8': '1'})
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    child = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1',
                              '--port', str(port), '--log-level', 'error'], cwd=ROOT, env=child_env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        with httpx.Client(base_url=f'http://127.0.0.1:{port}', timeout=20, trust_env=False,
                          follow_redirects=False, headers={'Authorization': f'Bearer {token}'}) as api:
            for _ in range(100):
                if child.poll() is not None:
                    raise RuntimeError('Isolated backend could not start.')
                try:
                    if api.get('/api/v1/health').status_code == 200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(.1)
            else:
                raise RuntimeError('Isolated backend did not become ready.')
            me = api.get('/api/v1/me')
            if me.status_code != 200 or me.json().get('role') != 'owner' or me.json().get('id') != uid:
                raise RuntimeError('Backend must authenticate the same staging Owner.')
            print('Authenticated staging Owner on isolated loopback backend.')
            yield api
    finally:
        child.terminate()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def get_json(api, path):
    result = api.get(path)
    if result.status_code != 200:
        raise RuntimeError(f'GET {path} failed: HTTP {result.status_code}')
    return result.json()


def fixture_order(api, po_id):
    order = get_json(api, '/api/v1/purchase-orders/' + str(po_id))
    if not (order.get('reason') or '').startswith(MARKER):
        raise RuntimeError(f'Fixture reason must start with {MARKER}.')
    if order.get('created_by_ai'):
        raise RuntimeError('Use a dedicated manual staging PO fixture.')
    if not order.get('purchase_order_items'):
        raise RuntimeError('Fixture must contain items.')
    return order
