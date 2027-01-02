"""Opt-in Web Push API. RPC user operations use only the authenticated caller JWT."""
import base64
import ipaddress
import importlib.util
import os
import re
import socket
from urllib.parse import urlsplit
from uuid import UUID
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
if __package__:
    from .security import Caller, Headers
else:
    from security import Caller, Headers
router = APIRouter(prefix='/api/v1/push', tags=['web-push'])
HOSTS = {'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'}


def endpoint_url(value: str, resolve: bool = False) -> str:
    u = urlsplit(value)
    host = u.hostname or ''
    if (len(value) > 2048 or u.scheme != 'https' or u.username or u.password or u.fragment
            or u.netloc != host or not u.path.startswith('/') or u.path == '/'
            or not (host in HOSTS or re.fullmatch(r'[a-z0-9-]+\.notify\.windows\.com', host))
            or not re.fullmatch(r'https://[A-Za-z0-9_/?=&%+.:~-]+', value)):
        raise ValueError('Provider push tidak didukung.')
    if resolve:
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
            raise ValueError('Alamat provider tidak publik.')
    return value


def decoded(value: str, size: int) -> bytes:
    if not re.fullmatch(r'[A-Za-z0-9_-]+={0,2}', value):
        raise ValueError('Key tidak valid.')
    raw = base64.urlsafe_b64decode(value + '=' * (-len(value) % 4))
    if len(raw) != size:
        raise ValueError('Panjang key tidak valid.')
    return raw


def verify_point(value):
    raw = decoded(value, 65)
    if raw[0] != 4:
        raise ValueError('Public key tidak valid.')
    try:
        from cryptography.hazmat.primitives.asymmetric import ec
    except ImportError:
        raise ValueError('Dependency Web Push belum terpasang.') from None
    ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Keys(Input):
    p256dh: str = Field(min_length=87, max_length=88)
    auth: str = Field(min_length=22, max_length=24)

    @field_validator('p256dh')
    @classmethod
    def public_key(cls, value):
        verify_point(value)
        return value

    @field_validator('auth')
    @classmethod
    def authentication_key(cls, value):
        decoded(value, 16)
        return value


class Subscription(Input):
    endpoint: str = Field(min_length=20, max_length=2048)
    keys: Keys
    device_name: str = Field(default='Perangkat', max_length=100)
    browser: str = Field(default='', max_length=80)
    platform: str = Field(default='', max_length=80)

    @field_validator('endpoint')
    @classmethod
    def provider(cls, value):
        return endpoint_url(value)


class Unsubscribe(Input):
    endpoint: str = Field(min_length=20, max_length=2048)


class Device(Input):
    id: UUID


class Preferences(Input):
    push_enabled: bool | None = None
    stock_alerts: bool | None = None
    expiry_alerts: bool | None = None
    anomaly_alerts: bool | None = None
    purchase_order_alerts: bool | None = None
    report_alerts: bool | None = None
    failure_alerts: bool | None = None


def configuration():
    if os.getenv('WEB_PUSH_ENABLED', 'false').lower() != 'true' or importlib.util.find_spec('pywebpush') is None:
        return None
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        public, private = os.environ['VAPID_PUBLIC_KEY'], os.environ['VAPID_PRIVATE_KEY']
        key = serialization.load_der_private_key(base64.urlsafe_b64decode(private + '=' * (-len(private) % 4)), None)
        if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
            return None
        point = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        subject = os.environ['VAPID_SUBJECT']
        if decoded(public, 65) != point or not re.fullmatch(r'mailto:[^\s@]+@[^\s@]+', subject):
            return None
        return {'public': public, 'private': private, 'subject': subject}
    except (ImportError, KeyError, ValueError, TypeError):
        return None


async def rpc(request, headers, action, data=None):
    response = await request.app.state.client.post('/rest/v1/rpc/push_manage', headers=headers,
                                                  json={'p_action': action, 'p_data': data or {}})
    if response.is_error:
        try:
            code = response.json().get('code', '')
        except ValueError:
            code = ''
        status = {'42501': 403, 'PT404': 404, 'PT409': 409, 'PT429': 429, '22023': 422}.get(code, 503)
        raise HTTPException(status, {403: 'Akses push ditolak.', 404: 'Perangkat tidak ditemukan.',
            409: 'Lepaskan subscription browser lama atau aktifkan preferensi push.',
            429: 'Terlalu banyak permintaan. Coba satu menit lagi.', 422: 'Subscription tidak valid.'}.get(
                status, 'Web Push belum tersedia. Periksa migration 022.'))
    return response.json()


@router.get('/config')
async def config(caller: Caller, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    settings = configuration()
    return {'enabled': bool(settings), 'public_key': settings['public'] if settings else None}


@router.post('/subscribe')
async def subscribe(body: Subscription, request: Request, caller: Caller, headers: Headers):
    if not configuration():
        raise HTTPException(503, 'Web Push belum dikonfigurasi.')
    return await rpc(request, headers, 'subscribe', body.model_dump(exclude={'keys'}) | body.keys.model_dump())


@router.post('/unsubscribe')
async def unsubscribe(body: Unsubscribe, request: Request, caller: Caller, headers: Headers):
    return await rpc(request, headers, 'unsubscribe', body.model_dump())


@router.get('/devices')
async def devices(request: Request, caller: Caller, headers: Headers):
    return await rpc(request, headers, 'devices')


@router.delete('/devices/{item_id}')
async def remove_device(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    return await rpc(request, headers, 'delete', {'id': str(item_id)})


@router.get('/preferences')
async def preferences(request: Request, caller: Caller, headers: Headers):
    return await rpc(request, headers, 'preferences')


@router.patch('/preferences')
async def update_preferences(body: Preferences, request: Request, caller: Caller, headers: Headers):
    return await rpc(request, headers, 'update_preferences', body.model_dump(exclude_none=True))


@router.post('/test')
async def test_notification(body: Device, request: Request, caller: Caller, headers: Headers):
    if not configuration():
        raise HTTPException(503, 'Web Push belum dikonfigurasi.')
    return await rpc(request, headers, 'test', {'id': str(body.id)})
