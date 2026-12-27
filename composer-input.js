// Chromium, WebKit and OS IMEs do not all order compositionend and Enter
// identically. Track the physical Enter cycle in addition to isComposing.
export function imeGuard(input, delay = 80) {
  let composing = false;
  let justCommitted = false;
  let timer;
  const reset = () => {
    clearTimeout(timer);
    justCommitted = false;
  };
  input.addEventListener("compositionstart", () => {
    reset();
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    justCommitted = true;
    clearTimeout(timer);
    // Candidate selection may finish before the unmarked Enter keydown on
    // macOS/WebKit. Keyup normally releases it; timeout covers pointer choice.
    timer = setTimeout(reset, delay);
  });
  input.addEventListener("keyup", (event) => {
    if (event.key === "Enter" || event.keyCode === 13 || event.keyCode === 229)
      reset();
  });
  input.addEventListener("blur", () => { composing = false; reset(); });
  return {
    get active() { return composing; },
    blocks(event) {
      if (composing || event.isComposing || event.keyCode === 229 || event.which === 229)
        return true; // Leave the candidate commit's native default intact.
      if (event.key === "Enter" && justCommitted) {
        reset();
        event.preventDefault(); // Commit already completed; no extra newline/send.
        return true;
      }
      if (event.key === "Enter" && event.repeat) {
        event.preventDefault();
        return true;
      }
      return false;
    },
  };
}

// Stable conversation slots and draft:<id> tabs can be restored. Older
// throwaway tab IDs have no owner metadata, so they remain in memory.
export function createDraftStore(storage,onError=()=>{}) {
  const prefix = "uwa.chat.draft:";
  const drafts = new Map();
  let storageFailed=false;
  const fail=()=>{if(!storageFailed){storageFailed=true;onError();}};
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) {
        const value = storage.getItem(key);
        if (value) drafts.set(key.slice(prefix.length), value);
      }
    }
  } catch {fail();}
  return {
    get storageFailed(){return storageFailed;},
    get: (key) => drafts.get(key),
    set(key, value) {
      if (!key) return;
      if (value) drafts.set(key, value);
      else drafts.delete(key);
      if (!key.includes(":")) return;
      try {
        if (value) storage.setItem(prefix + key, value);
        else storage.removeItem(prefix + key);
      } catch {fail();} // Keep draft in memory even if storage quota is exhausted.
    },
    delete(key) {
      drafts.delete(key);
      try { storage.removeItem(prefix + key); } catch {fail();}
    },
    keys: () => drafts.keys(),
    values: () => drafts.values(),
  };
}
