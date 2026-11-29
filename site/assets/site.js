(function () {
  var STORAGE_KEY = "agora-agents-lang";
  var languages = [];
  var current = null;
  var fallback = null;
  var requestId = 0;

  function get(obj, path) {
    if (!obj) return undefined;
    var parts = path.split(".");
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== "object") return undefined;
      cur = cur[parts[i]];
    }
    return typeof cur === "string" ? cur : undefined;
  }

  function text(key) {
    var value = get(current, key);
    if (value == null) value = get(fallback, key);
    return value;
  }

  window.agoraI18n = { text: text, generation: 0 };

  function known(code) {
    for (var i = 0; i < languages.length; i++) {
      if (languages[i].code === code) return languages[i];
    }
    return null;
  }

  function readStorage() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }

  function writeStorage(code) {
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch (e) {
      /* Private mode can block storage. The URL still carries the choice. */
    }
  }

  function browserCodes() {
    var list = navigator.languages && navigator.languages.length
      ? navigator.languages
      : [navigator.language || "en"];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      var tag = String(list[i]).toLowerCase();
      out.push(tag);
      out.push(tag.split("-")[0]);
    }
    return out;
  }

  function choose() {
    var params = new URLSearchParams(location.search);
    var fromUrl = (params.get("lang") || "").toLowerCase();
    if (known(fromUrl)) return { code: fromUrl, remember: true };
    var stored = (readStorage() || "").toLowerCase();
    if (known(stored)) return { code: stored, remember: false };
    var browser = browserCodes();
    for (var i = 0; i < browser.length; i++) {
      if (known(browser[i])) return { code: browser[i], remember: false };
    }
    return { code: "en", remember: false };
  }

  function setUrl(code, push) {
    var url = new URL(location.href);
    if (url.searchParams.get("lang") === code) return;
    url.searchParams.set("lang", code);
    var state = { lang: code };
    if (push) history.pushState(state, "", url);
    else history.replaceState(state, "", url);
  }

  function apply() {
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var value = text(nodes[i].getAttribute("data-i18n"));
      if (value != null) nodes[i].textContent = value;
    }
    var alts = document.querySelectorAll("[data-i18n-alt]");
    for (var j = 0; j < alts.length; j++) {
      var alt = text(alts[j].getAttribute("data-i18n-alt"));
      if (alt != null) alts[j].setAttribute("alt", alt);
    }
    var labels = document.querySelectorAll("[data-i18n-aria]");
    for (var k = 0; k < labels.length; k++) {
      var label = text(labels[k].getAttribute("data-i18n-aria"));
      if (label != null) labels[k].setAttribute("aria-label", label);
    }
    var title = text("meta.title");
    if (title) document.title = title;
    var description = text("meta.description");
    var meta = document.querySelector('meta[name="description"]');
    if (meta && description) meta.setAttribute("content", description);
    window.agoraI18n.generation += 1;
    document.dispatchEvent(new Event("agora-i18n"));
  }

  function markCurrent(code) {
    var links = document.querySelectorAll("[data-lang]");
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute("data-lang") === code) links[i].setAttribute("aria-current", "true");
      else links[i].removeAttribute("aria-current");
    }
    document.documentElement.lang = code;
  }

  function renderSwitcher(code) {
    var nav = document.querySelector("[data-lang-switch]");
    if (!nav) return;
    var label = nav.getAttribute("aria-label");
    nav.textContent = "";
    if (label) nav.setAttribute("aria-label", label);
    for (var i = 0; i < languages.length; i++) {
      var item = languages[i];
      var link = document.createElement("a");
      link.href = "?lang=" + encodeURIComponent(item.code);
      link.lang = item.code;
      link.hreflang = item.code;
      link.setAttribute("data-lang", item.code);
      link.textContent = item.label;
      if (item.code === code) link.setAttribute("aria-current", "true");
      link.addEventListener("click", onPick);
      nav.appendChild(link);
    }
  }

  function onPick(event) {
    event.preventDefault();
    var code = this.getAttribute("data-lang");
    if (!known(code)) return;
    writeStorage(code);
    activate(code, true);
  }

  function load(code) {
    return fetch("i18n/" + code + ".json").then(function (res) {
      if (!res.ok) throw new Error(code);
      return res.json();
    });
  }

  function activate(code, push) {
    var ticket = ++requestId;
    var pack = code === "en" ? load("en") : Promise.all([load(code), load("en")]);
    return pack.then(function (result) {
      if (ticket !== requestId) return;
      if (code === "en") {
        current = result;
        fallback = result;
      } else {
        current = result[0];
        fallback = result[1];
      }
      apply();
      markCurrent(code);
      setUrl(code, push);
    }).catch(function () {
      if (code !== "en") return activate("en", false);
    });
  }

  window.addEventListener("popstate", function () {
    var params = new URLSearchParams(location.search);
    var code = (params.get("lang") || "en").toLowerCase();
    if (!known(code)) code = "en";
    writeStorage(code);
    activate(code, false);
  });

  var copyButton = document.querySelector("[data-copy]");
  if (copyButton) {
    copyButton.addEventListener("click", function () {
      var block = document.querySelector(".install");
      if (!block) return;
      var value = block.textContent.replace(/\n$/, "");
      var done = function () {
        copyButton.textContent = text("try.copied") || "Copied";
        window.setTimeout(function () {
          copyButton.textContent = text("try.copy") || "Copy";
        }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(done).catch(function () {});
      }
    });
  }

  fetch("i18n/languages.json")
    .then(function (res) {
      if (!res.ok) throw new Error("languages");
      return res.json();
    })
    .then(function (list) {
      if (!Array.isArray(list) || !list.length) throw new Error("languages");
      languages = list;
      var choice = choose();
      renderSwitcher(choice.code);
      if (choice.remember) writeStorage(choice.code);
      return activate(choice.code, false);
    })
    .catch(function () {
      document.documentElement.lang = "en";
    });
})();
