#!/bin/zsh
cd "${0:A:h}" || exit 1
python3 - <<'PY'
import hashlib
import json
from pathlib import Path
import urllib.request
import zipfile

headers = {'User-Agent': 'MinecraftAITownSetup/1.0 (https://openai.com/codex/)'}
def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120)

try:
    with fetch('https://fill.papermc.io/v3/projects/paper/versions/1.21.6/builds') as response:
        builds = json.load(response)
    stable = [build for build in builds if build['channel'] == 'STABLE']
    if not stable:
        raise RuntimeError('No stable Paper 1.21.6 build found.')
    build = max(stable, key=lambda item: item['id'])
    download = build['downloads']['server:default']
    expected = download['checksums']['sha256']
    target = Path('paper.jar')
    if target.exists():
        raise RuntimeError('paper.jar already exists; leaving it unchanged.')
    temporary = Path('paper.jar.download')
    print('Downloading Paper 1.21.6 build', build['id'], flush=True)
    checksum = hashlib.sha256()
    with fetch(download['url']) as response, temporary.open('wb') as output:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            output.write(chunk)
            checksum.update(chunk)
    if checksum.hexdigest() != expected:
        temporary.unlink()
        raise RuntimeError('SHA-256 verification failed.')
    if not zipfile.is_zipfile(temporary):
        temporary.unlink()
        raise RuntimeError('Downloaded file is not a valid JAR.')
    temporary.rename(target)
    print('Success:', target.resolve())
    print('SHA-256 verified:', expected)
except Exception as error:
    print('Download failed:', error)
    raise SystemExit(1)
PY
result=$?
read -k 1 '?Press any key to close...'
print
exit "$result"
