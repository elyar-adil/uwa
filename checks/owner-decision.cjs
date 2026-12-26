// Operate the actual renderer dialog, including when stacked over another modal.
module.exports = (js, wait) => async (approve) => {
  const selector = "dialog.owner-confirm[open]";
  await wait(`!!document.querySelector('${selector}')`);
  await js(`document.querySelector('${selector} [data-decision=${approve ? "confirm" : "cancel"}]').click()`);
  await wait("!document.querySelector('dialog.owner-confirm')");
};
