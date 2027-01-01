import base64

import pytest
from fastapi.testclient import TestClient

from yuzu_server.app import MAX_FAILURES, create_app
from yuzu_server.store import version_of

TOKEN = 'ab' * 32
SALT = 'cd' * 16
AUTH = {'Authorization': f'Bearer {TOKEN}'}
NOTE = 'abcdef0123456789'
SETUP = {'salt': SALT, 'token': TOKEN, 'vault_key': base64.b64encode(b'key').decode()}


@pytest.fixture
def empty(tmp_path):
    return TestClient(create_app(tmp_path))


@pytest.fixture
def client(empty):
    assert empty.post('/api/setup', json=SETUP).status_code == 201
    return empty


def etag(data: bytes) -> str:
    return f'"{version_of(data)}"'


def test_setup_creates_the_vault_once(empty, tmp_path):
    assert empty.get('/api/auth').status_code == 404
    assert empty.get('/api/files', headers=AUTH).status_code == 401  # no vault, no access
    assert empty.post('/api/setup', json=SETUP).status_code == 201
    assert empty.get('/api/auth').json() == {'salt': SALT}
    assert (tmp_path / 'vault-key.age').read_bytes() == b'key'
    assert TOKEN not in (tmp_path / 'auth.json').read_text()  # only the token's hash is kept
    # a second device cannot overwrite the vault
    other = {**SETUP, 'token': 'ef' * 32, 'vault_key': base64.b64encode(b'other').decode()}
    assert empty.post('/api/setup', json=other).status_code == 409
    assert empty.get('/api/vault-key', headers=AUTH).content == b'key'


def test_legacy_key_file_is_renamed(tmp_path):
    (tmp_path / 'identity.age').write_bytes(b'previous')
    create_app(tmp_path)
    assert not (tmp_path / 'identity.age').exists()
    assert (tmp_path / 'vault-key.age').read_bytes() == b'previous'


def test_setup_refuses_an_existing_vault_key(empty, tmp_path):
    (tmp_path / 'vault-key.age').write_bytes(b'previous')
    assert empty.post('/api/setup', json=SETUP).status_code == 409
    assert (tmp_path / 'vault-key.age').read_bytes() == b'previous'


@pytest.mark.parametrize('field,value', [('salt', 'short'), ('token', 'x' * 64), ('vault_key', '***')])
def test_setup_validates_its_input(empty, field, value):
    assert empty.post('/api/setup', json={**SETUP, field: value}).status_code in (400, 422)


def test_token_required(client):
    assert client.get('/api/files').status_code == 401
    assert client.get('/api/vault-key').status_code == 401
    assert client.get('/api/files', headers={'Authorization': 'Bearer wrong'}).status_code == 401
    assert client.get('/api/files', headers=AUTH).status_code == 200


def test_too_many_wrong_tokens(client):
    wrong = {'Authorization': 'Bearer ' + 'ef' * 32}
    for _ in range(MAX_FAILURES):
        assert client.get('/api/files', headers=wrong).status_code == 401
    assert client.get('/api/files', headers=wrong).status_code == 429


def test_create_read_list(client, tmp_path):
    r = client.put(f'/api/files/{NOTE}', content=b'v1', headers={**AUTH, 'If-None-Match': '*'})
    assert r.status_code == 200
    assert r.headers['ETag'] == etag(b'v1')
    assert (tmp_path / 'notes' / f'{NOTE}.md.age').read_bytes() == b'v1'

    r = client.get(f'/api/files/{NOTE}', headers=AUTH)
    assert r.content == b'v1' and r.headers['ETag'] == etag(b'v1')
    assert client.get('/api/files', headers=AUTH).json() == [{'id': NOTE, 'version': version_of(b'v1')}]


def test_write_needs_a_base_version(client):
    assert client.put(f'/api/files/{NOTE}', content=b'v1', headers=AUTH).status_code == 428


def test_create_conflicts_if_exists(client):
    headers = {**AUTH, 'If-None-Match': '*'}
    assert client.put(f'/api/files/{NOTE}', content=b'v1', headers=headers).status_code == 200
    r = client.put(f'/api/files/{NOTE}', content=b'other', headers=headers)
    assert r.status_code == 412 and r.headers['ETag'] == etag(b'v1')


def test_update_and_conflict(client):
    client.put(f'/api/files/{NOTE}', content=b'v1', headers={**AUTH, 'If-None-Match': '*'})
    # two clients start from v1: first come, first served
    assert client.put(f'/api/files/{NOTE}', content=b'v2a', headers={**AUTH, 'If-Match': etag(b'v1')}).status_code == 200
    r = client.put(f'/api/files/{NOTE}', content=b'v2b', headers={**AUTH, 'If-Match': etag(b'v1')})
    assert r.status_code == 412 and r.headers['ETag'] == etag(b'v2a')
    # refused until the client starts from the current version
    assert client.put(f'/api/files/{NOTE}', content=b'v2b', headers={**AUTH, 'If-Match': etag(b'v1')}).status_code == 412
    assert client.get(f'/api/files/{NOTE}', headers=AUTH).content == b'v2a'
    assert client.put(f'/api/files/{NOTE}', content=b'v3', headers={**AUTH, 'If-Match': etag(b'v2a')}).status_code == 200


def test_update_of_deleted_note_conflicts(client):
    r = client.put(f'/api/files/{NOTE}', content=b'v2', headers={**AUTH, 'If-Match': etag(b'v1')})
    assert r.status_code == 412 and 'ETag' not in r.headers


def test_delete(client):
    client.put(f'/api/files/{NOTE}', content=b'v1', headers={**AUTH, 'If-None-Match': '*'})
    assert client.delete(f'/api/files/{NOTE}', headers=AUTH).status_code == 428
    assert client.delete(f'/api/files/{NOTE}', headers={**AUTH, 'If-Match': etag(b'old')}).status_code == 412
    assert client.delete(f'/api/files/{NOTE}', headers={**AUTH, 'If-Match': etag(b'v1')}).status_code == 204
    assert client.get(f'/api/files/{NOTE}', headers=AUTH).status_code == 404
    assert client.delete(f'/api/files/{NOTE}', headers={**AUTH, 'If-Match': etag(b'v1')}).status_code == 404
    assert client.get('/api/files', headers=AUTH).json() == []


@pytest.mark.parametrize('bad', ['..', 'a', 'ABCDEFGH12', 'abc.def.ghi', 'a' * 65])
def test_invalid_ids(client, bad):
    assert client.put(f'/api/files/{bad}', content=b'x', headers={**AUTH, 'If-None-Match': '*'}).status_code in (400, 404)


def test_downloads_are_served_without_a_token(tmp_path):
    downloads = tmp_path / 'downloads'
    downloads.mkdir()
    (downloads / 'yuzu-windows.zip').write_bytes(b'zip')
    (downloads / 'yuzu-android.apk').write_bytes(b'apk')
    (downloads / 'yuzu-linux.AppImage').write_bytes(b'appimage')
    (downloads / 'yuzu-linux.tar.gz').write_bytes(b'tar')
    static = tmp_path / 'static'
    static.mkdir()
    (static / 'index.html').write_text('webapp')
    client = TestClient(create_app(tmp_path / 'data', static, downloads))
    assert client.get('/download/yuzu-windows.zip').content == b'zip'
    assert client.head('/download/yuzu-windows.zip').headers['content-type'] == 'application/zip'
    assert client.head('/download/yuzu-android.apk').headers['content-type'] == 'application/vnd.android.package-archive'
    assert client.head('/download/yuzu-linux.AppImage').headers['content-type'] == 'application/vnd.appimage'
    assert client.head('/download/yuzu-linux.tar.gz').headers['content-type'] == 'application/x-tar'
    assert client.head('/download/missing.zip').status_code == 404  # not the webapp's page
    assert client.get('/').text == 'webapp'
