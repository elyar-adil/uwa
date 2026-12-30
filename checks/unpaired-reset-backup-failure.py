"""Inject backup I/O failure only in a newly generated disposable test home."""
import hashlib, json, os, sys
from pathlib import Path
root=Path(__file__).resolve().parents[1]
fixture=Path(sys.argv[1]).resolve()
assert fixture.name.startswith('uwa-reset-proof.') and fixture.parent.samefile(Path(os.environ.get('RUNNER_TEMP',os.environ.get('TMPDIR','/tmp'))))
base=fixture/'home/.uwa'; assert Path.home().resolve()==fixture/'home'
source=(root/'remote-bootstrap.py').read_text()
# Load same production implementation without invoking its stdin entrypoint.
namespace={};exec(compile(source.rsplit('\ntry:\n    print(json.dumps({"value": process()}))',1)[0],str(root/'remote-bootstrap.py'),'exec'),namespace)
files={name:(root/name).read_text() for name in namespace['FILES']}
manifest={name:hashlib.sha256(value.encode()).hexdigest() for name,value in files.items()}
old={name:hashlib.sha256((fixture/'old'/name).read_bytes()).hexdigest() for name in namespace['FILES']}
a=json.loads(sys.argv[2]);a.update(files=files,oldManifest=old,oldRuntime=a['expectedOldRuntime']);
real=namespace['reset_inventory'];calls=[]
def fail_copy(path,destination=None,skip=()):
    if destination is not None and destination.name=='service' and destination.parent.name.startswith('.backup-incomplete-'):
        calls.append('failure');raise OSError('Disposable injected backup-copy failure')
    return real(path,destination,skip)
namespace['reset_inventory']=fail_copy
try:
    namespace['reset_unpaired'](a,base,base/'remote-runtime',manifest)
except OSError as error:
    assert 'Disposable injected backup-copy failure' in str(error)
else:
    raise AssertionError('Expected backup copy failure')
assert calls==['failure'];assert not (base/'remote-upgrade.json').exists();assert not (base/'service/daemon.lock').exists()
assert namespace['existing_node']()==a['expectedNode']
assert not list(base.glob('backup-*'));assert list(base.glob('.backup-incomplete-*'))
print('PASS injected backup copy failure: original state and runtime retained; no activated backup/reset; own admission marker released')
