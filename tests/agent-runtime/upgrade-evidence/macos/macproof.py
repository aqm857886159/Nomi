"""Single-use proof in an ephemeral hosted macOS job. No input path/device parameters."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import shutil
import subprocess
import sys

HEAD = '3b82ace06b5dc2bb07702a5b92fe20be235dacc5'
HDI = '/usr/bin/hdiutil'
stage = 'runner'
proof = {'head': HEAD, 'ok': False, 'mounted': False, 'detached': False}


def require(condition):
    if not condition:
        raise RuntimeError(stage)


def main():
    global stage
    require(len(sys.argv) == 1 and sys.platform == 'darwin' and os.geteuid() != 0)
    for name, value in {'GITHUB_ACTIONS': 'true', 'RUNNER_OS': 'macOS',
                        'GITHUB_EVENT_NAME': 'workflow_dispatch',
                        'GITHUB_REPOSITORY': 'aqm857886159/Nomi'}.items():
        require(os.environ.get(name) == value)
    require(os.environ.get('RUNNER_ENVIRONMENT', os.getenv('NOMI_RUNNER_ENVIRONMENT')) == 'github-hosted')
    parent = Path(os.environ['RUNNER_TEMP'])
    ws = Path(os.environ['GITHUB_WORKSPACE']).resolve(strict=True)
    require(parent.is_absolute() and parent.name == '_temp' and parent.resolve(strict=True) == parent)
    require(parent.is_dir() and parent.stat().st_uid == os.geteuid() and os.path.commonpath([ws, Path.cwd()]) == str(ws))
    node = Path(shutil.which('node')).resolve(strict=True)
    helper = Path(__file__).resolve().with_name('storage.mjs')
    require(helper.is_file() and not helper.is_symlink())
    token = secrets.token_hex(12)
    base = parent / ('nomi-exfat-' + token)
    base.mkdir(mode=0o700)
    home, temp, mount = [base / d for d in ('home', 'tmp', 'mount')]
    for d in (home, temp, mount):
        d.mkdir(mode=0o700)
    env = dict(PATH='/usr/bin:/bin:/usr/sbin:/sbin:' + str(node.parent), HOME=str(home),
               TMPDIR=str(temp), LANG='en_US.UTF-8', GIT_NO_LAZY_FETCH='1', GIT_ALLOW_PROTOCOL='',
               GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_NOSYSTEM='1', GIT_OPTIONAL_LOCKS='0',
               ELECTRON_SKIP_BINARY_DOWNLOAD='1', NOMI_TEST_NETWORK_GUARD='1', NOMI_MCP_HTTP_PORT='0',
               NOMI_INTAKE_TOKEN='', NOMI_INTAKE_ENDPOINT='', TSX_DISABLE_CACHE='1')

    def run(*args, limit=45, check=True):
        return subprocess.run(args, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=limit, check=check)

    stage = 'candidate'
    git = ['/usr/bin/git', '--no-optional-locks', '-c', 'core.fsmonitor=false']
    require(run(*git, 'rev-parse', 'HEAD').stdout.strip().decode() == HEAD)
    require(not run(*git, 'status', '--porcelain', '--untracked-files=all').stdout)
    require(run(*git, 'rev-parse', '--show-toplevel').stdout.strip().decode() == str(Path.cwd()))
    v = run(node, '-v').stdout.decode().strip()
    require(v.startswith('v24.') and int(v.split('.')[1]) >= 15)
    run(node, '--check', helper)
    run(node, '--import', 'tsx', '-e', 'require.resolve("electron")')
    proof['node'] = v

    # Exactly one job-generated blank raw image. No host drive selection or device writes.
    image = base / 'proof.img'
    label = 'NOMIBLANK'
    local_dev = base.stat().st_dev
    stage = 'verify-blank'
    packed = parent / 'blank-input' / 'empty.img.gz'
    digest = os.environ['NOMI_BLANK_SHA256']
    size = 256 * 1024 * 1024
    require(packed.resolve(strict=True) == packed and packed.is_file() and packed.stat().st_nlink == 1)
    require(packed.stat().st_size <= 4 * 1024 * 1024 and re.fullmatch(r'[a-f0-9]{64}', digest))
    content = hashlib.sha256()
    with gzip.open(packed, 'rb') as source, image.open('xb') as output:
        written = 0
        while part := source.read(1024 * 1024):
            if not written:
                require(part[3:11] == b'EXFAT   ')
            written += len(part)
            require(written <= size)
            output.write(part)
            content.update(part)
    require(written == size and content.hexdigest() == digest)
    proof['verifiedBlank'] = True
    require(image.is_file() and not image.is_symlink() and image.stat().st_nlink == 1)
    require(mount.resolve(strict=True) == mount and not any(mount.iterdir()) and mount.stat().st_dev == local_dev)
    stage = 'attach'
    result = run(HDI, 'attach', '-imagekey', 'diskimage-class=CRawDiskImage', '-nobrowse', '-noautoopen', '-readwrite', '-mountpoint', mount, '-plist', image)
    stage = 'attach-identity'
    entries = [e for e in plistlib.loads(result.stdout)['system-entities'] if e.get('mount-point')]
    require(len(entries) == 1 and entries[0]['mount-point'] == str(mount))
    node_name = entries[0]['dev-entry']
    require(re.fullmatch(r'/dev/disk\d+(?:s\d+)?', node_name))
    device = mount.lstat().st_dev
    require(mount.resolve(strict=True) == mount and mount.is_dir() and device != local_dev)
    proof['mounted'] = True
    try:
        stage = 'verify-volume'
        info = plistlib.loads(run('/usr/sbin/diskutil', 'info', '-plist', mount).stdout)
        # Disk image byte size and allocatable filesystem capacity are different.
        # Size, boot sector and exact digest were verified on our private file before attach.
        stats = os.statvfs(mount)
        capacity = stats.f_blocks * stats.f_frsize
        fs_type = str(info.get('FilesystemType', '')).casefold()
        attrs = dict(sameNode=info.get('DeviceNode') == node_name,
                     samePoint=bool(info.get('MountPoint')) and os.path.samefile(info['MountPoint'], mount),
                     sameLabel=str(info.get('VolumeName', '')).strip().casefold() == label.casefold(),
                     isExfat=fs_type == 'exfat',
                     rawSize=image.stat().st_size, capacity=capacity, reportedSize=info.get('TotalSize'),
                     writable=os.access(mount, os.W_OK))
        proof['checks'] = attrs
        for field in ('sameNode', 'samePoint', 'sameLabel', 'isExfat', 'writable'):
            stage = 'verify-' + field
            require(attrs[field])
        stage = 'verify-capacity'
        require(attrs['rawSize'] == size and 0 < capacity <= size)
        proof.update(volume='exfat', size=size, mountMatched=True)
        stage = 'storage'
        env.update(NOMI_CHECKED_DEVICE=str(device), NOMI_CHECKED_HEAD=HEAD)
        p = run(node, '--import', 'tsx', helper, limit=180, check=False)
        rows = [json.loads(s) for s in p.stdout.splitlines() if s.startswith(b'{"pid":')]
        proof['events'] = [{k: row[k] for k in ('kind', 'phase', 'stage', 'code', 'syscall', 'accepted',
                            'requests', 'parts', 'checkpoints', 'sha256', 'counts', 'archiveExact',
                            'sourceRemoved', 'coldHistoryMatches', 'network', 'privateAccess') if k in row} for row in rows]
        if p.returncode:
            # No private project paths, text, environment or stderr in the receipt.
            diagnostic = (p.stdout + p.stderr).decode('utf8', 'replace')
            proof['nodeExit'] = p.returncode
            proof['nodeCodes'] = sorted(set(re.findall(r'\b(?:ERR_[A-Z_]+|EACCES|EPERM|ENOSPC|EROFS|ENOTSUP|EEXIST|EXDEV|ENOENT|EINVAL|ENOTDIR|EIO|ENOSYS)\b', diagnostic)))
            proof['nodeLines'] = sorted(set(re.findall(r'storage\.mjs:(\d+):\d+', diagnostic)))[:10]
        require(p.returncode == 0 and len(rows) == 6 and len({e['pid'] for e in rows}) == 1)
        first, one, two, saved, archive, end = rows
        require(first['kind'] == 'versions' and first['current'] == HEAD)
        for r, phase, parts in ((one, 'exfat-first', 2), (two, 'exfat-repeat', 4)):
            require(r['phase'] == phase and r['stage'] == 'persisted' and r['parts'] == parts)
            require(r['accepted'] == r['requests'] == 1)
        require(saved['kind'] == 'preserved' and saved['session'] and saved['history'] and saved['manifest'])
        require(archive['kind'] == 'exfat-legacy-archive' and archive['ok'] and archive['archiveExact'])
        require(archive['sourceRemoved'] and archive['coldHistoryMatches'] and archive['head'] == HEAD)
        require(end['kind'] == 'finished' and end['network'] == 'guard-only' and end['onVolume'])
        proof.update(session=True, preserved=True, legacy=True)
    finally:
        previous = stage
        stage = 'detach'
        require(mount.resolve(strict=True) == mount and mount.lstat().st_dev == device)
        run(HDI, 'detach', mount)
        require(not mount.exists() or mount.lstat().st_dev == local_dev)
        proof['detached'] = True
        stage = previous
    stage = 'complete'
    proof['ok'] = True


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        proof['error'] = type(exc).__name__
        if isinstance(exc, subprocess.CalledProcessError):
            proof['exit'] = exc.returncode
            if stage in ('attach', 'detach', 'verify-volume'):
                proof['detail'] = re.sub(r'/[^\\s]+', '<path>', exc.stderr.decode('utf8', 'replace'))[:180]
    print(json.dumps(dict(proof, stage=stage)), flush=True)
    sys.exit(0 if proof['ok'] else 1)
