import sys,json,os,subprocess,hashlib,shutil,sqlite3,stat,re,time
from pathlib import Path

def digest(data):
    return hashlib.sha256(data).hexdigest()

def remote_node_id():
    # Read only the owner daemon's persisted identity, never inherit a
    # UWA_STATE_DIR/Bot credential from a shell startup or route.
    service=Path.home()/'.uwa'/'service'
    db=service/'state.sqlite'
    if not db.exists() and not db.is_symlink(): return None
    for path,kind in [(service.parent,stat.S_ISDIR),(service,stat.S_ISDIR),(db,stat.S_ISREG)]:
        meta=path.lstat()
        if not kind(meta.st_mode) or meta.st_uid!=os.getuid() or meta.st_mode & 0o077:
            raise ValueError('Unsafe Uwa node identity database')
    with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=5) as conn:
        row=conn.execute("SELECT value FROM service_meta WHERE key='nodeId'").fetchone()
    if row is None: return None
    if not isinstance(row[0],str) or not re.fullmatch('[a-f0-9-]{36}',row[0]):
        raise ValueError('Invalid persisted Uwa node identity')
    return row[0]

def git(*args,check=True):
    r=subprocess.run(['git',*args],capture_output=True,encoding='utf8',errors='replace',timeout=25,env={**os.environ,'LC_ALL':'C'})
    if check and r.returncode: raise ValueError(r.stderr or r.stdout)
    return r.stdout[:500000]

def managed_opencode():
    folder=Path.home()/'.uwa'/'bin'
    marker=folder/'.opencode.json'
    binary=folder/('opencode.exe' if os.name=='nt' else 'opencode')
    try:
        for item in (folder.parent,folder,marker,binary):
            info=item.lstat()
            if not (stat.S_ISREG if item in (marker,binary) else stat.S_ISDIR)(info.st_mode):return
            if os.name!='nt' and (info.st_uid!=os.getuid() or info.st_mode & 0o022):return
        if marker.stat().st_size>4096:return
        meta=json.loads(marker.read_text('utf8'))
        if (meta['package'].startswith('opencode-') and meta['size']==binary.stat().st_size
            and re.fullmatch('[a-f0-9]{64}',meta['sha256']) and os.access(binary,os.X_OK)):
            return str(binary)
    except (OSError,ValueError,KeyError,AttributeError,TypeError):return

def git_state(root,node):
    has_git=bool(shutil.which('git'))
    repository=False
    if has_git:
        try:
            repository=git('rev-parse','--is-inside-work-tree').strip()=='true'
        except ValueError as error:
            # An unidentified/unsafe Git repository is not equivalent to a
            # directory with no repository. Fail closed for a pinned node.
            if node and 'not a git repository' not in str(error):
                raise
    head=git('rev-parse','--verify','HEAD',check=False).strip() if repository else ''
    branch=git('branch','--show-current',check=False).strip() if repository else ''
    if node and repository and not head:
        # Only a genuinely unborn branch has no baseline; permission or
        # corruption errors must not be silently treated as an empty repo.
        if not branch:
            raise ValueError('Cannot establish pinned Git HEAD')
        status=subprocess.run(['git','show-ref','--verify','--quiet','refs/heads/'+branch],capture_output=True,timeout=25).returncode
        if status!=1:
            raise ValueError('Cannot establish pinned Git HEAD')
    top=str(Path(git('rev-parse','--show-toplevel').strip()).resolve(strict=True)) if repository else None
    return dict(root=str(root),head=head,repository=repository,branch=branch,
        agents=[x for x in ('codex','claude','opencode','gemini') if shutil.which(x) or (x=='opencode' and managed_opencode())],
        binding=dict(nodeId=node,root=str(root),repoRoot=top,base=head,branch=branch) if node else None)

def workspace(q,inspect=False):
    root=Path(q['root']).expanduser().resolve(strict=True)
    if not root.is_dir(): raise ValueError('Workspace must be a directory')
    expected=q.get('binding')
    node=remote_node_id()
    if expected is not None:
        if not isinstance(expected,dict) or not node or expected.get('nodeId')!=node:
            raise ValueError('Pinned SSH node identity mismatch; refusing operation')
        if expected.get('root')!=str(root):
            raise ValueError('Pinned workspace root changed; refusing operation')
    elif node and not inspect:
        raise ValueError('Uwa node is now identifiable; reconnect to a pinned workspace before accessing it')
    # Git environmental overrides can target a different worktree from cwd.
    if node:
        redirects={'GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR',
            'GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_NAMESPACE',
            'GIT_CONFIG','GIT_CONFIG_COUNT','GIT_CONFIG_PARAMETERS','GIT_PREFIX',
            'GIT_CEILING_DIRECTORIES','GIT_DISCOVERY_ACROSS_FILESYSTEM','GIT_QUARANTINE_PATH'}
        for name in list(os.environ):
            if name in redirects or name.startswith(('GIT_CONFIG_KEY_','GIT_CONFIG_VALUE_')):
                os.environ.pop(name,None)
    os.chdir(root)
    if Path.cwd()!=root:
        raise ValueError('Pinned workspace root changed; refusing operation')
    info=git_state(root,node)
    if expected is not None:
        actual=info['binding']
        if expected.get('repoRoot')!=actual['repoRoot']:
            raise ValueError('Pinned Git worktree root changed; refusing operation')
        if not inspect and (expected.get('base')!=actual['base'] or expected.get('branch')!=actual['branch']):
            raise ValueError('Pinned workspace Git base or branch changed; reopen project and confirm revision')
    return root,info


MAX_FILE=2_000_000
LIMIT="仅支持 2 MB 以内的文本文件"
CHANGED="文件已在外部修改，请先比较改动"
MOVED="文件已删除或移动，请检查原路径，未保存的编辑仍保留"
INVALID="文件不是有效的 UTF-8 文本，无法无损编辑"
NO_LINK=getattr(os,"O_NOFOLLOW",0)|getattr(os,"O_NONBLOCK",0)|getattr(os,"O_BINARY",0)
SKIP={".git","node_modules","dist","__pycache__",".venv",".uwa-outputs"}

def open_below(root,p,flags,mode=0o666):
    # The SSH process already entered the confirmed root. Open directories
    # relative to pinned descriptors, so a queued folder cannot become a link.
    relative=p.relative_to(root)
    if os.name!="posix":
        if p.resolve()!=p: raise ValueError(MOVED)
        return os.open(p,flags|NO_LINK,mode)
    directory=None
    try:
        for part in relative.parts[:-1]:
            parent=os.open(part,os.O_RDONLY|os.O_DIRECTORY|NO_LINK,dir_fd=directory)
            if directory is not None: os.close(directory)
            directory=parent
        return os.open(relative.name or ".",flags|NO_LINK,mode,dir_fd=directory)
    finally:
        if directory is not None: os.close(directory)

def stamp(s):
    return s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns

def version(s,data):
    return digest(f"{s.st_dev}:{s.st_ino}\0".encode()+data)

def write_bytes(f,data):
    f.seek(0)
    view=memoryview(data)
    while view:
        n=f.write(view)
        if not n: raise OSError("无法写入文件")
        view=view[n:]
    f.truncate(len(data))
    os.fsync(f.fileno())

def text_file(root,p,q):
    save=q["op"]=="save"
    if save:
        body=q["body"]
        if not isinstance(body,str) or "\0" in body: raise ValueError(INVALID)
        try: data=body.encode("utf8")
        except UnicodeError: raise ValueError(INVALID)
        if len(data)>MAX_FILE: raise ValueError(LIMIT)
    source=root/q["path"]
    try:
        expected=p.lstat()
        if not stat.S_ISREG(expected.st_mode): raise ValueError(LIMIT)
        fd=open_below(root,p,os.O_RDWR if save else os.O_RDONLY)
        with os.fdopen(fd,"r+b" if save else "rb",buffering=0) as f:
            if os.name=="posix":
                import fcntl
                fcntl.flock(fd,fcntl.LOCK_EX if save else fcntl.LOCK_SH)
            else:
                import msvcrt
                msvcrt.locking(fd,msvcrt.LK_LOCK,1)
            def verify(s):
                if not os.path.samestat(expected,s) or source.resolve(strict=True)!=p:
                    raise ValueError(MOVED)
                if stamp(p.lstat())!=stamp(s): raise ValueError(CHANGED)
            s=os.fstat(fd)
            if not stat.S_ISREG(s.st_mode) or s.st_size>MAX_FILE: raise ValueError(LIMIT)
            verify(s)
            original=f.read(MAX_FILE+1)
            if len(original)!=s.st_size: raise ValueError(CHANGED)
            if b"\0" in original: raise ValueError("无法打开二进制文件")
            try: text=original.decode("utf8")
            except UnicodeError: raise ValueError(INVALID)
            current=version(s,original)
            verify(s)
            if not save: return dict(body=text,version=current)
            if current!=q["version"]: raise ValueError(CHANGED)
            if data==original: return current
            try:
                write_bytes(f,data)
            except OSError:
                written=f.tell()
                f.seek(0)
                partial=f.read(MAX_FILE+1)
                if partial!=original and partial in (data,data[:written]+original[written:]):
                    try: write_bytes(f,original)
                    except OSError: raise ValueError("写入未完成，请保留编辑并检查磁盘内容")
                raise
            latest=os.fstat(fd)
            f.seek(0)
            if latest.st_size!=len(data) or f.read(MAX_FILE+1)!=data: raise ValueError(CHANGED)
            verify(latest)
            return version(latest,data)
    except (FileNotFoundError,NotADirectoryError):
        if save: raise ValueError(MOVED)
        raise

def scan(root,q):
    listing=q["op"]=="fileIndex"
    needle=q.get("query","").casefold()
    if not listing and not needle: return []
    hits=[]
    size=0
    pending=[""]
    while pending:
        base=pending.pop()
        directory=root/base
        fd=None
        try:
            if os.name=="posix":
                fd=open_below(root,directory,os.O_RDONLY|os.O_DIRECTORY)
            elif directory.resolve()!=directory: continue
            dirs,files=[],[]
            overflow=False
            with os.scandir(directory if fd is None else fd) as entries:
                for item in entries:
                    name=item.name
                    try:
                        name.encode("utf8")
                        if item.is_symlink(): continue
                        if item.is_dir(follow_symlinks=False):
                            if name not in SKIP: dirs.append(name)
                        elif item.is_file(follow_symlinks=False):
                            if listing and len(files)>=50000:
                                overflow=True
                                break
                            files.append(name)
                    except (OSError,UnicodeError): continue
            pending.extend(base+d+"/" for d in sorted(dirs,reverse=True))
            for name in sorted(files):
                rel=base+name
                if listing:
                    size+=len(json.dumps(rel))+2
                    if len(hits)>=50000 or size>6000000: return dict(files=hits,truncated=True)
                    hits.append(rel)
                    continue
                try:
                    if fd is not None: file=os.open(name,os.O_RDONLY|NO_LINK,dir_fd=fd)
                    else: file=open_below(root,root/rel,os.O_RDONLY)
                    with os.fdopen(file,"rb") as f:
                        s=os.fstat(file)
                        if not stat.S_ISREG(s.st_mode) or not 0<s.st_size<=MAX_FILE: continue
                        data=f.read(s.st_size+1)
                    if len(data)!=s.st_size or b"\0" in data: continue
                    text=data.decode("utf8")
                    if needle not in text.casefold():continue
                    for n,line in enumerate(text.splitlines(),1):
                        if needle in line.casefold():
                            hits.append([rel,n,line.strip()[:160]])
                            if len(hits)>=100:return hits
                except (OSError,UnicodeError,ValueError): continue
            if overflow:return dict(files=hits,truncated=True)
        except OSError: continue
        finally:
            if fd is not None: os.close(fd)
    return dict(files=hits,truncated=False) if listing else hits


TREE_ERROR="工作树路径或仓库身份已变化，请重新核对"
TREE_ID=re.compile(r"[a-f0-9]{12}")
TREE_SHA=re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")
TREE_LIMIT=16

def tree_env():
    env={k:v for k,v in os.environ.items() if not re.match(
        r"GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CONFIG(?:_COUNT|_PARAMETERS|_KEY_\d+|_VALUE_\d+)?|PREFIX|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|QUARANTINE_PATH)$",k)}
    env.update(GIT_OPTIONAL_LOCKS="0",GIT_TERMINAL_PROMPT="0",LC_ALL="C")
    return env

def tree_git(cwd,*args):
    r=subprocess.run(["git","-c","core.fsmonitor=false",*args],cwd=cwd,capture_output=True,env=tree_env(),timeout=20)
    if r.returncode:raise ValueError(r.stderr.decode(errors="replace")[:1000] or TREE_ERROR)
    if len(r.stdout)>8000000:raise ValueError("工作树信息过多，请在终端中检查")
    try: return r.stdout.decode("utf8").removesuffix("\n").removesuffix("\r")
    except UnicodeError:raise ValueError("工作树信息含非 UTF-8 文本，无法无损显示")

def checked_dir(p):
    if not p.is_dir() or p.resolve(strict=True)!=p:raise ValueError(TREE_ERROR)
    return p

def tree_text(p):
    info=p.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_size>32768 or p.resolve()!=p:
        raise ValueError(TREE_ERROR)
    with os.fdopen(os.open(p,os.O_RDONLY|NO_LINK),"rb") as f:
        if not os.path.samestat(info,os.fstat(f.fileno())):raise ValueError(TREE_ERROR)
        data=f.read(32769)
        if len(data)!=info.st_size:raise ValueError(TREE_ERROR)
    return data.decode("utf8").rstrip("\r\n")

def tree_location(ctx,i,prefix="uwa"):
    if not isinstance(i,str) or not TREE_ID.fullmatch(i) or prefix not in ("uwa","orbit"):
        raise ValueError("工作树编号无效")
    folder=ctx["repo"].parent/("."+prefix+"-worktrees")/i
    return dict(id=i,prefix=prefix,dir=folder,root=str(folder/ctx["root"].relative_to(ctx["repo"])),branch=prefix+"/"+i)

def tree_context(root,info):
    repo,common=tree_git(root,"rev-parse","--show-toplevel","--git-common-dir").splitlines()
    repo=checked_dir(Path(repo))
    common=checked_dir(Path(os.path.abspath(root/common)))
    if not root.is_relative_to(repo) or info["binding"] and info["binding"]["repoRoot"]!=str(repo):
        raise ValueError(TREE_ERROR)
    ctx=dict(root=root,repo=repo,common=common,trees={},binding=info["binding"])
    for record in tree_git(root,"worktree","list","--porcelain","-z").split("\0\0"):
        lines=record.split("\0")
        if not lines[0].startswith("worktree "):continue
        folder=Path(lines[0][9:])
        if folder==repo or not folder.is_absolute() or not TREE_ID.fullmatch(folder.name):continue
        for prefix in ("uwa","orbit"):
            row=tree_location(ctx,folder.name,prefix)
            if row["dir"]!=folder:continue
            row.update(head=next((x[5:] for x in lines if x.startswith("HEAD ")),""),
                current=next((x[18:] for x in lines if x.startswith("branch refs/heads/")),""),
                locked=any(x=="locked" or x.startswith("locked ") for x in lines),registered=True)
            ctx["trees"][row["branch"]]=row
    return ctx

def tree_marker(ctx,row):
    folder=checked_dir(row["dir"])
    checked_dir(Path(row["root"]))
    pointer=folder/".git"
    line=tree_text(pointer)
    if not line.startswith("gitdir: "):raise ValueError(TREE_ERROR)
    admin=Path(os.path.abspath(folder/line[8:]))
    if admin.parent!=ctx["common"]/"worktrees":raise ValueError(TREE_ERROR)
    checked_dir(admin)
    if Path(os.path.abspath(admin/tree_text(admin/"gitdir")))!=pointer or \
       Path(os.path.abspath(admin/tree_text(admin/"commondir")))!=ctx["common"]:
        raise ValueError(TREE_ERROR)
    return admin/"uwa-origin.json"

def tree_record(ctx,row,base):
    return dict(v=1,id=row["id"],branch=row["branch"],base=base,source=str(ctx["root"]),
        repo=str(ctx["repo"]),common=str(ctx["common"]),root=row["root"],checkout=str(row["dir"]),
        nodeId=(ctx["binding"] or {}).get("nodeId"))

def tree_checkout(ctx,row):
    top,common,head,ref=tree_git(row["dir"],"rev-parse","--show-toplevel","--git-common-dir","HEAD",
                                 "--symbolic-full-name","HEAD").splitlines()
    if Path(top)!=row["dir"] or Path(os.path.abspath(row["dir"]/common))!=ctx["common"] or \
       head!=row["head"] or ref!="refs/heads/"+row["branch"]:raise ValueError(TREE_ERROR)

def tree_receipt(ctx,row,known):
    if not row.get("registered") or not TREE_SHA.fullmatch(row["head"]):raise ValueError(TREE_ERROR)
    marker=tree_marker(ctx,row)
    present=os.path.lexists(marker)
    record=json.loads(tree_text(marker)) if present else None
    if present and (not isinstance(record,dict) or not TREE_SHA.fullmatch(record.get("base",""))
        or record!=tree_record(ctx,row,record["base"])):raise ValueError(TREE_ERROR)
    if known and (known.get("root")!=row["root"] or known.get("branch")!=row["branch"] or
        not TREE_SHA.fullmatch(known.get("base","")) or record and known["base"]!=record["base"]):
        raise ValueError(TREE_ERROR)
    if row["current"]!=row["branch"]:raise ValueError("工作树分支已改变，请核对当前检出状态")
    tree_checkout(ctx,row)
    base=(record or known or {}).get("base")
    if base and base!=row["head"]:tree_git(row["dir"],"merge-base","--is-ancestor",base,row["head"])
    return base,bool(record)

def tree_row(ctx,row,known):
    result={k:row.get(k) for k in ("id","prefix","branch","current","head","root","locked")}
    result["base"]=(known or {}).get("base")
    if not os.path.lexists(row["dir"]):
        return dict(result,state="missing",reason="工作树目录已移除或不在原路径")
    try:
        base,recorded=tree_receipt(ctx,row,known)
        entries=iter(tree_git(row["dir"],"status","--porcelain=v1","-z","--untracked-files=all",
                             "--ignored=matching","--ignore-submodules=none").split("\0"))
        tracked=untracked=ignored=conflicts=0
        for entry in entries:
            code=entry[:2]
            if not code:continue
            if code=="??":untracked+=1
            elif code=="!!":ignored+=1
            else:
                tracked+=1
                if "U" in code or code in ("AA","DD"):conflicts+=1
                if "R" in code or "C" in code:next(entries,None)
        changes=tree_git(row["dir"],"diff","--name-only","-z","--no-ext-diff","--no-textconv",base,"--").count("\0") if base else tracked
        return dict(result,state="ready",base=base,recorded=recorded,changes=changes,tracked=tracked,
            untracked=untracked,ignored=ignored,conflicts=conflicts)
    except (ValueError,OSError,TypeError,subprocess.SubprocessError) as e:
        return dict(result,state="blocked",reason=str(e) if re.match("[\u3400-\u9fff]",str(e)) else
                    "无法确认目录、Git 登记或来源，请保留并手动核对")

def tree_workspace(ctx,row,base):
    result=dict(root=row["root"],branch=row["branch"],base=base)
    if ctx["binding"]:
        result["binding"]=dict(nodeId=ctx["binding"]["nodeId"],root=row["root"],
            repoRoot=str(row["dir"]),branch=row["branch"],base=row.get("head",base))
    return result

def baseline_ref(ref):
    return ref=="HEAD" or isinstance(ref,str) and len(ref)<=1024 and re.match(r"^refs/(heads|remotes)/",ref)

def worktree_base_scope(ctx):
    return dict(root=str(ctx["root"]),repoRoot=str(ctx["repo"]),commonDir=str(ctx["common"]),nodeId=(ctx["binding"] or {}).get("nodeId"))

def same_baseline_scope(ctx,choice):
    return isinstance(choice,dict) and all(k in choice and choice[k]==v for k,v in worktree_base_scope(ctx).items()) and isinstance(choice.get("sha"),str) and TREE_SHA.fullmatch(choice["sha"]) and "ref" in choice and (choice["ref"] is None or baseline_ref(choice["ref"]))

def list_worktree_baselines(ctx):
    scope=worktree_base_scope(ctx)
    head=tree_git(ctx["root"],"rev-parse","--verify","HEAD")
    if not TREE_SHA.fullmatch(head):raise ValueError("需要先提交项目基线")
    choices=[dict(scope,ref="HEAD",sha=head)]
    rows=tree_git(ctx["root"],"for-each-ref","--count=33","--sort=-committerdate","--format=%(objectname)%09%(refname)%09%(symref)","refs/heads","refs/remotes").splitlines()
    for row in rows[:32]:
        sha,ref,sym=row.split("\t")
        if not sym and TREE_SHA.fullmatch(sha) and baseline_ref(ref):choices.append(dict(scope,ref=ref,sha=sha))
    commits=tree_git(ctx["root"],"log","--max-count=17","--format=%H","HEAD").splitlines()
    for sha in commits[1:16]:
        if TREE_SHA.fullmatch(sha):choices.append(dict(scope,ref=None,sha=sha))
    return dict(choices=choices,truncated=len(rows)>32 or len(commits)>16)

def selected_worktree_base(ctx,q):
    if "selection" not in q:return tree_git(ctx["root"],"rev-parse","--verify","HEAD")
    choice=q["selection"]
    if not same_baseline_scope(ctx,choice):raise ValueError("选定的基线工作区已变化，请重新选择")
    sha,ref=choice["sha"],choice["ref"]
    if ref is not None:
        if ref!="HEAD":tree_git(ctx["root"],"check-ref-format",ref)
        if tree_git(ctx["root"],"rev-parse","--verify",ref+"^{commit}")!=sha:raise ValueError("选定分支的提交已变化，请重新选择")
    else:
        try:tree_git(ctx["root"],"merge-base","--is-ancestor",sha,"HEAD")
        except ValueError:raise ValueError("选定历史提交已不在当前 HEAD 历史中，请重新选择")
    if tree_git(ctx["root"],"cat-file","-t",sha)!="commit":raise ValueError("选定基线不是提交")
    nested=ctx["root"].relative_to(ctx["repo"]).as_posix()
    if nested!="." and tree_git(ctx["root"],"cat-file","-t",sha+":"+nested)!="tree":raise ValueError("选定基线不包含项目目录")
    return sha

# One explicit metadata-only bounded checkout scan, never file contents or
# shared Git objects. POSIX uses descriptor-relative no-follow descent.
def scan_checkout_usage(root,max_entries=50000,max_ms=5000,max_depth=64):
    root=Path(root)
    root_info=root.lstat()
    def same(a,b):return a.st_dev==b.st_dev and a.st_ino==b.st_ino and stat.S_ISDIR(a.st_mode) and stat.S_ISDIR(b.st_mode)
    if not stat.S_ISDIR(root_info.st_mode) or root.resolve(strict=True)!=root:raise ValueError(TREE_ERROR)
    started=time.monotonic()
    reasons=set();inodes=set()
    data=dict(entries=0,files=0,dirs=0,hardlinkAliases=0,links=0,special=0,mounts=0,errors=0)
    logical=allocated=0
    blocks_available=os.name!="nt" and hasattr(root_info,"st_blocks")
    anchored=os.scandir in os.supports_fd and os.stat in os.supports_dir_fd and os.open in os.supports_dir_fd and hasattr(os,"O_NOFOLLOW") and hasattr(os,"O_DIRECTORY")
    stopped=False
    def error(reason):
        data["errors"]+=1;reasons.add(reason)
    def budget():
        nonlocal stopped
        if (time.monotonic()-started)*1000>=max_ms:reasons.add("time");stopped=True
        return not stopped
    def walk(source,canonical,expected,depth,parent=None):
        nonlocal logical,allocated,blocks_available,stopped
        if not budget():return
        if depth>max_depth:reasons.add("depth");return
        fd=None
        try:
            if anchored:
                fd=os.open(source,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent)
                if not same(os.fstat(fd),expected):error("changed");return
                lookup=fd
            else:
                if not same(Path(source).lstat(),expected) or Path(source).resolve(strict=True)!=canonical:error("changed");return
                lookup=source
            with os.scandir(lookup) as entries:
                if not anchored and (not same(Path(source).lstat(),expected) or Path(source).resolve(strict=True)!=canonical):error("changed");return
                data["dirs"]+=1
                for entry in entries:
                    if not budget():break
                    if depth==0 and entry.name==".git":continue
                    if data["entries"]>=max_entries:reasons.add("entries");stopped=True;break
                    data["entries"]+=1
                    if not anchored and (not same(Path(source).lstat(),expected) or Path(source).resolve(strict=True)!=canonical):error("changed");break
                    child=canonical/entry.name
                    try:st=os.stat(entry.name,dir_fd=fd,follow_symlinks=False) if anchored else child.lstat()
                    except OSError:error("read");continue
                    if stat.S_ISLNK(st.st_mode):data["links"]+=1;continue
                    if st.st_dev!=root_info.st_dev:data["mounts"]+=1;continue
                    if stat.S_ISDIR(st.st_mode):walk(entry.name if anchored else child,child,st,depth+1,fd);continue
                    if not stat.S_ISREG(st.st_mode):data["special"]+=1;continue
                    if st.st_nlink>1 and st.st_ino>0:
                        identity=(st.st_dev,st.st_ino)
                        if identity in inodes:data["hardlinkAliases"]+=1;continue
                        inodes.add(identity)
                    data["files"]+=1;logical+=st.st_size
                    blocks=getattr(st,"st_blocks",None)
                    if not isinstance(blocks,int) or blocks<0:blocks_available=False
                    else:allocated+=blocks*512
            if not anchored and (not same(Path(source).lstat(),expected) or Path(source).resolve(strict=True)!=canonical):error("changed")
        except OSError:error("read")
        finally:
            if fd is not None:os.close(fd)
    walk(root,root,root_info,0)
    if not same(root.lstat(),root_info) or root.resolve(strict=True)!=root:raise ValueError(TREE_ERROR)
    return dict(data,logicalBytes=str(logical),allocatedBytes=str(allocated) if blocks_available else None,
        complete=not reasons,reasons=sorted(reasons),sampledAt=int(time.time()*1000),limits=dict(entries=max_entries,ms=max_ms,depth=max_depth))

def worktrees(root,info,q):
    op=q["op"]
    ctx=tree_context(root,info)
    if q["op"]=="worktreeBaselines":return list_worktree_baselines(ctx)
    registered=ctx["trees"]
    if op=="worktrees":
        known={}
        for entry in q.get("known",[]):
            if not isinstance(entry,dict) or not isinstance(entry.get("id"),str) or not TREE_ID.fullmatch(entry["id"]):continue
            i=entry["id"]
            row=tree_location(ctx,i,"orbit" if entry.get("branch")=="orbit/"+i else "uwa")
            known[row["branch"]]=entry
            registered.setdefault(row["branch"],row)
        page=q.get("page",0)
        if not isinstance(page,int) or page<0:page=0
        selected=sorted(registered)[page*TREE_LIMIT:(page+1)*TREE_LIMIT]
        return dict(items=[tree_row(ctx,registered[k],known.get(k)) for k in selected],
            total=len(registered),page=page,pageSize=TREE_LIMIT)
    row=tree_location(ctx,q.get("id"),q.get("prefix","uwa"))
    if op=="worktree":
        if row["prefix"]!="uwa":raise ValueError(TREE_ERROR)
        folder=row["dir"]
        if os.path.lexists(folder.parent):checked_dir(folder.parent)
        if row["branch"] in registered or os.path.lexists(folder):raise ValueError("工作树已存在，请先核对来源")
        base=selected_worktree_base(ctx,q)
        if not TREE_SHA.fullmatch(base):raise ValueError("需要先提交项目基线")
        tree_git(root,"worktree","add","-b",row["branch"],str(folder),base)
        marker=tree_marker(ctx,row)
        fd=os.open(marker,os.O_WRONLY|os.O_CREAT|os.O_EXCL|NO_LINK,0o600)
        with os.fdopen(fd,"w",encoding="utf8") as f:
            json.dump(tree_record(ctx,row,base),f)
            f.flush()
            os.fsync(f.fileno())
        return tree_workspace(ctx,row,base)
    row=registered.get(row["branch"])
    if not row:raise ValueError(TREE_ERROR)
    if op=="worktreeUsage":
        if not isinstance(q.get("head"),str) or not TREE_SHA.fullmatch(q["head"]) or q["head"]!=row["head"]:raise ValueError(TREE_ERROR)
        base,_=tree_receipt(ctx,row,q.get("known"))
        if not base:raise ValueError("工作树来源未确认，不能读取占用")
        usage=scan_checkout_usage(row["dir"])
        again,_=tree_receipt(ctx,row,q.get("known"))
        if again!=base:raise ValueError(TREE_ERROR)
        return dict(usage,id=row["id"],branch=row["branch"],root=row["root"],head=row["head"],base=base)
    result=tree_row(ctx,row,q.get("known"))
    if result["state"]!="ready":raise ValueError(result["reason"])
    base=result["base"]
    if op=="worktreeRecover":
        if row["prefix"]!="uwa" or not result["recorded"] or base!=row["head"] or \
           any(result[k] for k in ("locked","tracked","untracked","ignored","conflicts")) or \
           (("selection" in q and (not same_baseline_scope(ctx,q["selection"]) or q["selection"]["sha"]!=base)) or ("selection" not in q and tree_git(root,"rev-parse","--verify","HEAD")!=base)):
            raise ValueError("工作树已存在且状态无法安全找回，请在工作树管理中查看")
        tree_checkout(ctx,row)
        return tree_workspace(ctx,row,base)
    if op!="worktreeInspect" or q.get("head") and q["head"]!=row["head"]:raise ValueError(TREE_ERROR)
    if q.get("mode")=="open":
        tree_checkout(ctx,row)
        return dict(workspace=tree_workspace(ctx,row,base))
    if q.get("mode")!="diff":return result
    diff=tree_git(row["dir"],"diff","--no-color","--no-ext-diff","--no-textconv",base or row["head"],"--")
    if len(diff.encode())>2000000:raise ValueError("差异超过 2 MB，请打开工作树分批审查")
    tree_checkout(ctx,row)
    return dict(diff=diff,base=base,head=row["head"],untracked=result["untracked"])

def main(q):
    op=q['op']
    root,info=workspace(q,inspect=op=='info')
    if op=='info': return info
    if info['binding'] and op in ('stage','commit','worktree','integrate') and info['binding']['repoRoot']!=str(root):
        raise ValueError('Open the pinned Git worktree root before changing Git state')
    p=(root/q.get('path','')).resolve()
    if not p.is_relative_to(root):
        raise ValueError('路径超出项目范围')
    if info['binding'] and '.git' in p.relative_to(root).parts:
        raise ValueError('Git metadata must be changed through the Git operations')
    if op in ("worktree","worktreeBaselines","worktrees","worktreeInspect","worktreeRecover","worktreeUsage"):
        return worktrees(root,info,q)
    if op=='integrate':
        if not TREE_ID.fullmatch(q['id']) or not TREE_SHA.fullmatch(q['base']):raise ValueError('工作树参数无效')
        ctx=tree_context(root,info)
        candidates=[row for row in ctx["trees"].values() if row["id"]==q["id"]]
        if len(candidates)!=1:raise ValueError(TREE_ERROR)
        row=candidates[0]
        repo,src=ctx["repo"],row["dir"]
        tree_receipt(ctx,row,dict(root=row["root"],branch=row["branch"],base=q["base"]))
        if info['binding']:
            source=q.get('sourceBinding')
            if not isinstance(source,dict) or source.get('nodeId')!=info['binding']['nodeId'] or source.get('repoRoot')!=str(src) or source.get('root')!=row["root"] or source.get('base')!=row["head"] or source.get('branch')!=row["branch"]:
                raise ValueError('Pinned source worktree changed; refusing integration')
        patch=subprocess.check_output(['git','-C',str(src),'diff','--binary','--no-color','--no-textconv','--no-ext-diff',q['base'],'--'],env=tree_env(),timeout=25)
        tree_checkout(ctx,row)
        if not patch.strip():raise ValueError('暂无可带回的改动，新文件需先在工作树暂存')
        if len(patch)>2000000:raise ValueError('补丁过大，请在终端处理')
        try: preview=patch.decode('utf-8')
        except UnicodeDecodeError: raise ValueError('补丁含非 UTF-8 文本，无法无损预览，请在终端处理')
        if q.get('hash')!=digest(patch):return dict(hash=digest(patch),patch=preview)
        for flag in [['--check'],[]]:
            r=subprocess.run(['git','apply',*flag,'-'],input=patch,cwd=repo,env=tree_env(),capture_output=True,timeout=25)
            if r.returncode:raise ValueError(r.stderr.decode(errors='replace'))
        return dict(applied=True)
    if op=='review':
        if not re.fullmatch('[0-9a-f]{40,64}',q['base']):raise ValueError('无效版本')
        return git('status','--short')+'\n'+git('diff','--no-color',q['base'])
    if op=="list":
        return sorted([[x.name,not x.is_symlink() and x.is_dir()] for x in p.iterdir()
                       if x.name not in (".git","node_modules","__pycache__")],key=lambda a:(not a[1],a[0].lower()))
    if op in ("read","save"):
        return text_file(root,p,q)
    if op=="create":
        source=root/q["path"]
        parent=source.parent.resolve(strict=True)
        if not parent.is_relative_to(root):raise ValueError("路径超出项目范围")
        if os.name=="posix":
            fd=open_below(root,parent,os.O_RDONLY|os.O_DIRECTORY)
            try:
                if q.get("folder"): os.mkdir(source.name,dir_fd=fd)
                else: os.close(os.open(source.name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|NO_LINK,0o666,dir_fd=fd))
            finally:os.close(fd)
        elif q.get("folder"): (parent/source.name).mkdir()
        else: (parent/source.name).touch(exist_ok=False)
        return True
    if op in ("search","fileIndex"):return scan(root,q)
    if op=="cancelSearch":return True
    if op=='status':
        return git('status','--short')+'\n'+git('diff','--no-color')+'\n'+git('diff','--cached','--no-color')
    if op=='stage':return git('add','-A','--','.')
    if op=='commit':
        output=git('commit','-m',q['message'])
        return dict(output=output,info=git_state(root,info['binding']['nodeId'])) if info['binding'] else output
    if op=='log':return git('log','-30','--oneline','--decorate')
    raise ValueError('未知操作')
def run_worker():
    if len(sys.argv)>1:
        # PTY and noninteractive Bot/provider command start: validate identity,
        # canonical root and revision on the very SSH connection which execs it.
        q=json.loads(sys.argv[1])
        workspace(q)
        args=q['argv']
        if not isinstance(args,list) or not args or not all(isinstance(a,str) for a in args):
            raise ValueError('Invalid workspace command')
        if args[0]=='opencode':args[0]=managed_opencode() or args[0]
        os.execvp(args[0],args)
    else:
        print(json.dumps(main(json.load(sys.stdin))))
if __name__=='__main__':
    try:run_worker()
    except Exception as e:sys.exit(str(e))
