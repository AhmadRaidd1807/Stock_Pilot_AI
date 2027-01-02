"""Generate locally. Keep output in backend/.env.local or deployment secret storage."""
import base64
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


def generate():
    key = ec.generate_private_key(ec.SECP256R1())
    encode = lambda value: base64.urlsafe_b64encode(value).rstrip(b'=').decode('ascii')
    public = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    private = key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    return encode(public), encode(private)


if __name__ == '__main__':
    public, private = generate()
    print('VAPID_PUBLIC_KEY=' + public)
    print('VAPID_PRIVATE_KEY=' + private)
