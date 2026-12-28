// Historical conversations own their transcript, model, queue and context.
// Importing a catalog or observing newly defaulted fields is not a Bot edit.
export function catalogIdentityChanges(previous, next, migrate = false) {
  const changes = new Map();
  if (migrate) return changes;
  const before = new Map(previous.filter(p => !p.remote).map(p => [p.id, p]));
  for (const profile of next) {
    const prior = before.get(profile.id);
    if (profile.remote || !prior) continue;
    const patch = {};
    for (const field of ["name", "avatar", "color", "role", "memory"]) {
      const value = profile[field], old = prior[field];
      // Missing catalog values are not requests to remove saved metadata.
      // For legacy free text, an absent value and an empty string are equal.
      if (value === undefined || value === old ||
          (["role", "memory"].includes(field) && value === "" && old === undefined)) continue;
      patch[field] = value;
    }
    if (Object.keys(patch).length) changes.set(profile.id, patch);
  }
  return changes;
}
function* matchingMembers(group, changes) {
  // A remote conversation or primary registry is not a local historical chat.
  if (group.primary || group.p?.target || !Array.isArray(group.bots)) return;
  for (const member of group.bots) {
    const id = member.profileId || (group.mode === "solo" && group.profile?.id);
    const delta = changes.get(id);
    if (!delta) continue;
    const patch = {...delta};
    // Per-assignment roles and preferences are independent of the catalog.
    if (group.mode !== "room" && group.mode !== "solo") {
      delete patch.role;
      delete patch.memory;
    }
    if (group.mode === "room" && Object.hasOwn(patch, "role"))
      patch.role ||= "参与群聊，按用户要求完成任务。";
    yield [member, patch];
    if (group.mode === "solo" && group.profile?.id === id)
      yield [group.profile, delta];
  }
}
export function hasMemberIdentityChanges(group, changes) {
  for (const [target, patch] of matchingMembers(group, changes))
    if (Object.keys(patch).some(field => target[field] !== patch[field])) return true;
  return false;
}
export function applyMemberIdentityChanges(group, changes) {
  let changed = false;
  for (const [target, patch] of matchingMembers(group, changes)) {
    for (const [field, value] of Object.entries(patch)) {
      if (target[field] === value) continue;
      target[field] = value;
      changed = true;
    }
  }
  return changed;
}
