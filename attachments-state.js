// Shared by both desktop shells. A stored draft contains receipts only.
// Files are authenticated against the selected workspace by the backend.
export const limit = 8, maxFile = 512 * 1024 * 1024, maxTotal = 1024 * 1024 * 1024;
const storageKey = id => "uwa.attachment-draft:" + id;
const allowed = new Set(["image/png","image/jpeg","image/gif","image/webp","video/mp4","application/octet-stream"]);
const sources = new Set(["picker","drop","paste","screenshot","mobile","bot"]);
export const valid = item => item && typeof item.id === "string" && /^[a-f0-9]{32}$/.test(item.id) &&
  allowed.has(item.type) && sources.has(item.source) &&
  Number.isSafeInteger(item.size) && item.size >= 0 && item.size <= maxFile &&
  typeof item.name === "string" && item.name.length <= 255 && item.name.trim().length > 0 &&
  !/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(item.name) &&
  !/[. ]$/.test(item.name) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(item.name);
export const total = items => items.reduce((n,item)=>n + item.size,0);
export const scopeOf = p=>p && !p.target && typeof p.root==="string" && p.root ? {root:p.root} : null;

export function createAttachmentState({bridge,notice,storage=()=>localStorage}) {
  const drafts = new Map(), unsaved = new Set(), pending = new Map();
  function draft(id) {
    if (!drafts.has(id)) {
      let data;
      try { data = JSON.parse(storage().getItem(storageKey(id))); } catch {}
      drafts.set(id,{
        root:data?.root,
        items:Array.isArray(data?.items) ? data.items.filter(valid) : [],
      });
    }
    return drafts.get(id);
  }
  function set(id,data) {
    drafts.set(id,data);
    try {
      if (data.items.length) storage().setItem(storageKey(id),JSON.stringify(data));
      else storage().removeItem(storageKey(id));
      unsaved.delete(id);
      if (!data.items.length) drafts.delete(id);
    } catch {
      if (!unsaved.has(id)) notice("附件草稿暂存于内存，关闭后可能丢失");
      unsaved.add(id);
    }
  }
  async function prepare(p,items,{published=false}={}) {
    if (items==null || (Array.isArray(items) && !items.length)) return;
    const scope=scopeOf(p);
    if (!scope || (!bridge && !published)) throw Error("附件仅支持本地聊天");
    if (!Array.isArray(items) || items.length>limit || ![...items].every(valid) ||
        total(items)>maxTotal || new Set(items.map(file=>file.id)).size!==items.length)
      throw Error("请检查附件，单条消息最多 8 个文件、总计 1 GB");
    if (published && items.some(file=>file.source!=="mobile")) throw Error("仅支持手机端已发布的附件");
    // Tauri has no Electron file picker. Its mobile service validates and
    // retains the bytes before forwarding these receipts to the desktop.
    if (!bridge) return;
    // Claim the copies before persisting the queue. A slow database commit
    // must not allow a concurrent draft removal to invalidate the message.
    await Promise.all(items.map(async item=>{
      const actual = await bridge.request({op:"publish",scope,id:item.id});
      if (["id","name","size","type","source"].some(k=>actual[k]!==item[k]))
        throw Error("附件信息已变化，请重新添加");
    }));
  }
  const status = {
    get storageFailed(){return unsaved.size>0;},
    hasDraft:id=>!!(id && draft(id).items.length),
    pending:id=>id===undefined ? pending.size>0 : pending.has(id),
    prepare,
  };
  return {draft,set,pending,status};
}
