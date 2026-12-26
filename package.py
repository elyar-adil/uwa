"""Build portable releases using official Electron archives."""
import sys,subprocess,shutil,os,hashlib,plistlib,tempfile,json
from pathlib import Path
meta=json.load(open('package.json'))
ver=meta['devDependencies']['electron']
version=meta['version']
target=sys.argv[1] if len(sys.argv)>1 else 'linux-x64'
assert target in ['linux-x64','win32-x64','darwin-arm64','darwin-x64']
mac=target.startswith('darwin')
cache=Path(os.getenv('ELECTRON_ZIPS','cache')).absolute()
cache.mkdir(exist_ok=True)
def get(name):
    file=cache/name
    if not file.exists():
        subprocess.run(['curl','-fsSL',f'https://github.com/electron/electron/releases/download/v{ver}/{name}','-o',file],check=True)
    return file
runtime=get(f'electron-v{ver}-{target}.zip')
digest=hashlib.sha256(runtime.read_bytes()).hexdigest()
if not any(line.split()[0]==digest and line.split()[-1].lstrip('*')==runtime.name for line in get('SHASUMS256.txt').read_text().splitlines()):
    raise ValueError('Checksum mismatch')
release=Path('release').absolute()
release.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as d:
    base=Path(d)/'Uwa'
    subprocess.run(['unzip','-q',runtime,'-d',base],check=True)
    if mac:
        if sys.platform!='darwin':
            raise SystemExit('Build macOS releases on a Mac with Xcode Command Line Tools')
        bundle=base/'Uwa.app'
        (base/'Electron.app').rename(bundle)
        contents=bundle/'Contents'
        resources=contents/'Resources'
        # The app currently ships Chinese and English UI text. Retain their
        # Chromium resources before signing the modified framework.
        framework_resources=contents/'Frameworks/Electron Framework.framework/Versions/A/Resources'
        for locale in framework_resources.glob('*.lproj'):
            if locale.stem not in {'en','en_US','en-US','en_GB','en-GB','zh_CN','zh-CN','zh_TW','zh-TW','zh_HK','zh-HK','Base'}:
                shutil.rmtree(locale)
        plist=contents/'Info.plist'
        props=plistlib.loads(plist.read_bytes())
        shutil.copy("src-tauri/icons/icon.icns", resources/"uwa.icns")
        props["CFBundleIconFile"]="uwa.icns"
        props.update(CFBundleName='Uwa',CFBundleDisplayName='Uwa',CFBundleIdentifier='studio.orbit.desktop',CFBundleShortVersionString=version,CFBundleVersion=version,CFBundleExecutable='Uwa')
        (contents/"MacOS/Electron").rename(contents/"MacOS/Uwa")
        plist.write_bytes(plistlib.dumps(props))
    else:
        resources=base/'resources'
        ext='.exe' if target.startswith('win') else ''
        (base/('electron'+ext)).rename(base/('Uwa'+ext))
    (resources/'default_app.asar').unlink(missing_ok=True)
    app=resources/'app'
    app.mkdir()
    for name in ['package.json','main.cjs','preload.cjs','ssh.cjs','local.cjs','backend.cjs','projects.cjs','bots.cjs','service.cjs','memory.cjs','peers.cjs','server-identity.cjs','remote-channel.cjs','delegations.cjs','daemon.cjs','daemon-client.cjs','remote-daemon.cjs','remote-bootstrap.py','nodes.cjs','cli.cjs','worker.py']:
        shutil.copy(name,app)
    shutil.copytree('dist',app/'dist')
    shutil.copy('src-tauri/icons/icon.png',app/'tray.png')
    shutil.copytree('skills',app/'skills')
    src=Path('node_modules/node-pty')
    dest=app/src
    shutil.copytree(src/'lib',dest/'lib')
    for f in ['package.json','LICENSE']:
        shutil.copy(src/f,dest)
    if target=='linux-x64':
        (dest/'build/Release').mkdir(parents=True)
        shutil.copy(src/'build/Release/pty.node',dest/'build/Release')
    else:
        folder=Path('prebuilds')/target
        shutil.copytree(src/folder,dest/folder,ignore=shutil.ignore_patterns('*.pdb'))
        if mac:(dest/folder/'spawn-helper').chmod(0o755)
    for file in app.rglob('*'):
        file.chmod(0o755 if file.is_dir() or file.name=='spawn-helper' else 0o644)
    out=release/f'Uwa-{target}.zip'
    if mac:
        def sign(f):
            subprocess.run(['codesign','--force','--sign','-',str(f)],check=True)
        native=dest/'prebuilds'/target
        sign(native/'pty.node')
        sign(native/'spawn-helper')
        # Sign nested binaries and bundles inside-out, preserving framework symlinks.
        frameworks=contents/'Frameworks'
        for item in sorted(frameworks.rglob('*'),key=lambda p: -len(p.parts)):
            if item.is_symlink():
                continue
            if item.is_file() and (item.suffix=='.dylib' or os.access(item,os.X_OK)):
                if 'Mach-O' in subprocess.check_output(['file','-b',str(item)],text=True):
                    sign(item)
            elif item.is_dir() and item.suffix in ('.app','.framework','.xpc'):
                sign(item)
        sign(bundle)
        subprocess.run(['codesign','--verify','--deep','--strict','--verbose=2',bundle],check=True)
        subprocess.run(['ditto','-c','-k','--keepParent',base,Path(d)/'out.zip'],check=True)
    else:
        subprocess.run(['zip','-qy1r',Path(d)/'out.zip','Uwa'],cwd=d,check=True)
    shutil.move(str(Path(d)/'out.zip'),out)
