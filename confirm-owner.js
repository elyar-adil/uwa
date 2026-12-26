function ownerDialog(message) {
  const dialog = document.createElement("dialog");
  dialog.className = "owner-confirm";
  dialog.setAttribute("aria-labelledby", "owner-confirm-title");
  dialog.innerHTML = `
    <h2 id="owner-confirm-title"></h2>
    <div class="owner-confirm-actions">
      <button type="button" data-decision="cancel" autofocus>取消</button>
      <button type="button" data-decision="confirm" class="primary">确认</button>
    </div>`;
  const [title, ...details] = message.split("\n");
  dialog.querySelector("h2").textContent = title;
  if (details.length) {
    const description = document.createElement("p");
    description.id = "owner-confirm-details";
    description.textContent = details.join("\n");
    dialog.setAttribute("aria-describedby", description.id);
    dialog.querySelector("h2").after(description);
  }

  return new Promise((resolve, reject) => {
    let accepted = false;
    dialog.querySelector("[data-decision=cancel]").onclick = () => dialog.close();
    dialog.querySelector("[data-decision=confirm]").onclick = () => {
      if (!dialog.open) return;
      accepted = true;
      dialog.close();
    };
    // Escape and external close() both cancel, regardless of returnValue.
    dialog.onclose = () => {
      dialog.remove();
      resolve(accepted);
    };
    document.body.append(dialog);
    try {
      dialog.showModal();
    } catch (error) {
      dialog.remove();
      reject(error);
    }
  });
}

// A pending, rejected or non-boolean response never authorizes another action.
let pending = false;
export async function confirmOwner(message, ask = ownerDialog) {
  if (pending) return false;
  pending = true;
  try {
    return (await ask(message)) === true;
  } finally {
    pending = false;
  }
}
