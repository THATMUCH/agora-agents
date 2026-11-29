import { LATEST_RELEASE_API, PLATFORM_KEY, detectArch, detectDesktopOs, planDownload } from "./download.mjs";

const root = document.querySelector("[data-download]");
if (root) {
  const kicker = root.querySelector("[data-download-kicker]");
  const version = root.querySelector("[data-download-version]");
  const body = root.querySelector("[data-download-body]");
  const primary = root.querySelector("[data-download-primary]");
  const platforms = root.querySelector("[data-download-platforms]");
  const unsigned = root.querySelector("[data-download-unsigned]");
  let loaded = null;

  function label(key) {
    const i18n = window.agoraI18n;
    const value = i18n && i18n.text ? i18n.text(key) : undefined;
    return value == null ? "" : value;
  }

  function render() {
    if (!loaded || !window.agoraI18n || !window.agoraI18n.generation) return;
    const nav = navigator;
    const uaData = nav.userAgentData || {};
    const plan = planDownload({
      status: loaded.status,
      release: loaded.release,
      os: detectDesktopOs(nav.userAgent || "", nav.platform || "", uaData.platform || ""),
      arch: detectArch(nav.userAgent || "", uaData.architecture || ""),
    });
    if (kicker) kicker.textContent = label(plan.state === "ready" ? "download.kickerReady" : "download.kicker");
    if (version) version.textContent = plan.version ? " " + plan.version : "";
    if (body && plan.state === "ready") body.textContent = label("download.bodyReady");
    if (primary) {
      primary.href = plan.primary.href;
      const text = label(plan.primary.labelKey);
      if (text) primary.textContent = text;
    }
    if (platforms) {
      platforms.replaceChildren();
      for (const item of plan.platforms) {
        const li = document.createElement("li");
        const link = document.createElement("a");
        link.href = item.href;
        const name = label(PLATFORM_KEY[item.os]) || item.os;
        link.textContent = item.arch ? name + " (" + item.arch + ")" : name;
        li.appendChild(link);
        platforms.appendChild(li);
      }
      const caption = label("download.all");
      if (caption) platforms.setAttribute("aria-label", caption);
      platforms.hidden = plan.platforms.length === 0;
    }
    if (unsigned) unsigned.hidden = !plan.showUnsigned;
  }

  document.addEventListener("agora-i18n", render);
  render();

  fetch(LATEST_RELEASE_API, { credentials: "omit", referrerPolicy: "no-referrer" })
    .then(function (res) {
      if (!res.ok) return { status: res.status, release: null };
      return res.json().then(
        function (release) { return { status: 200, release: release }; },
        function () { return { status: 0, release: null }; },
      );
    })
    .catch(function () {
      return { status: 0, release: null };
    })
    .then(function (result) {
      loaded = result;
      render();
    });
}
