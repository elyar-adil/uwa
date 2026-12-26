// Frameless Electron on Windows/Linux draws its own minimize, maximize and
// close buttons in the renderer. Keep the restore icon and accessible label
// in sync with the real window state reported by the main process.
export function wireWindowControls(uwa) {
  const controls = uwa?.windowControls;
  if (!controls || uwa.mac) return;
  const min = document.querySelector("#winMin"),
    max = document.querySelector("#winMax"),
    close = document.querySelector("#winClose");
  if (!min || !max || !close) return;
  const apply = (state = {}) => {
    const maximized = !!state.maximized,
      fullScreen = !!state.fullScreen;
    document.body.classList.toggle("maximized", maximized);
    document.body.classList.toggle("fullscreen", fullScreen);
    const label = maximized ? "还原" : "最大化";
    max.title = label;
    max.setAttribute("aria-label", label);
  };
  const invoke = (call) => {
    Promise.resolve(call()).catch((error) => console.error("Window control", error));
  };
  min.addEventListener("click", () => invoke(() => controls.minimize()));
  max.addEventListener("click", () => invoke(() => controls.toggleMaximize()));
  close.addEventListener("click", () => invoke(() => controls.close()));
  controls.onState(apply);
  invoke(() => controls.state().then(apply));
}
