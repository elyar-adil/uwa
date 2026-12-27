#!/usr/bin/env python3
"""Build dependency-free Pages; choose only complete public preview releases."""
import argparse
import html
import json
from pathlib import Path
import re
import shutil
from string import Template

ROOT = Path(__file__).resolve().parent
REPOSITORY = 'https://github.com/elyar-adil/uwa'
TAG = re.compile(r'v(\d+\.\d+\.\d+)-preview\.(\d+)\Z')
FALLBACK = 'v2.0.14-preview.15'  # verified public release; never an unpublished version marker


def links(tag):
    match = TAG.fullmatch(tag)
    if not match:
        raise ValueError('not a Uwa preview tag')
    version = match[1]
    assets = {
        'mac_url': 'Uwa-tauri-mac-arm64.zip',
        'win_url': f'Uwa_{version}_x64-setup.exe',
        'linux_url': f'Uwa_{version}_amd64.deb',
        'checksum_url': 'SHA256SUMS.txt',
    }
    return {'release_tag': tag, 'release_url': f'{REPOSITORY}/releases/tag/{tag}',
            **{key: f'{REPOSITORY}/releases/download/{tag}/{name}' for key, name in assets.items()}}


def complete_preview(release):
    """Return exact trusted package links only for a complete public preview."""
    if not isinstance(release, dict) or release.get('draft') is not False or release.get('prerelease') is not True:
        return None
    tag = release.get('tag_name')
    if not isinstance(tag, str) or not TAG.fullmatch(tag):
        return None
    desired = links(tag)
    entries = release.get('assets')
    if not isinstance(entries, list):
        return None
    uploaded = {a.get('browser_download_url') for a in entries if isinstance(a, dict)
                and a.get('state') == 'uploaded' and isinstance(a.get('browser_download_url'), str)
                and type(a.get('size')) is int and a['size'] > 0}
    if not all(desired[k] in uploaded for k in ('mac_url', 'win_url', 'linux_url', 'checksum_url')):
        return None
    return desired


def select_release(releases, *, require_public=False):
    """Ignore drafts and partial previews; never downgrade a live build on API failure."""
    candidates = []
    if isinstance(releases, list):
        for release in releases:
            desired = complete_preview(release)
            if desired:
                match = TAG.fullmatch(desired['release_tag'])
                candidates.append((tuple(int(x) for x in match[1].split('.')) + (int(match[2]),), desired))
    if candidates:
        return max(candidates, key=lambda x: x[0])[1]
    if require_public:
        raise ValueError('No verified complete public preview; preserve the existing deployed website.')
    return links(FALLBACK)


def build(output, release_data=None, *, require_public=False):
    selected = select_release(release_data, require_public=require_public)
    texts = json.loads((ROOT / 'copy.json').read_text(encoding='utf-8'))
    template = Template((ROOT / 'index.template.html').read_text(encoding='utf-8'))
    output.mkdir(parents=True, exist_ok=True)
    for locale, folder, prefix in [('en', output, './'), ('zh-CN', output / 'zh', '../')]:
        folder.mkdir(parents=True, exist_ok=True)
        variables = {**texts[locale], **selected, 'lang': locale, 'prefix': prefix}
        escaped = {key: html.escape(value, quote=True) for key, value in variables.items()}
        (folder / 'index.html').write_text(template.substitute(escaped), encoding='utf-8')
    for asset in ('styles.css', 'site.js', 'orbit.js', 'flight.webp', 'stage.webp'):
        shutil.copyfile(ROOT / asset, output / asset)
    shutil.copyfile(ROOT.parent / 'app-icon.svg', output / 'app-icon.svg')
    # Pages is a scanner only. The phone client and authenticated API are
    # served from the user's own HTTPS origin. Never copy private settings,
    # connector executables, desktop code or build helpers to the public site.
    source = ROOT.parent / 'mobile'
    launcher = output / 'mobile'
    (launcher / 'vendor').mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source / 'launch.html', launcher / 'index.html')
    for asset in ('phone.css', 'connect.js', 'manifest.webmanifest', 'icon-180.png',
                  'icon-192.png', 'icon-512.png', 'vendor/jsQR.js', 'vendor/jsQR-LICENSE.txt'):
        shutil.copyfile(source / asset, launcher / asset)
    (output / '.nojekyll').touch()
    print(f'Built Uwa Pages with {selected["release_tag"]}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--release-json', type=Path)
    parser.add_argument('--require-public-release', action='store_true',
                        help='Fail rather than replacing the live site with an offline fallback.')
    args = parser.parse_args()
    release_data = None
    if args.release_json:
        try:
            release_data = json.loads(args.release_json.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            if args.require_public_release:
                parser.error('Release metadata unavailable; preserve the existing deployed website.')
            print('Release metadata unavailable; using verified fallback preview.')
    build(args.output, release_data, require_public=args.require_public_release)
