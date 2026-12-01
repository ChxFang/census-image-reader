import {loadPersonalKey, savePersonalKey, forgetPersonalKey} from "./personal-access.js";

export function accessControls(endpoint) {
  const el = id => document.getElementById(id);
  const field = el("credential"), remember = el("remember-personal"), forget = el("forget-personal");
  const radios = [...document.querySelectorAll("input[name=mode]")];
  const values = {personal:"", project:""};
  let mode = radios.find(r => r.checked).value;
  let stored = "", removalNeeded = false, message = "", personalEdited = false, preferenceEdited = false;
  let revision = 0, forgottenElsewhere = false;
  let channel;
  try { channel = new BroadcastChannel("census-records-personal-access"); } catch { /* Storage remains device-local. */ }

  function renderStorage() {
    forget.hidden = !stored && !removalNeeded;
    const saved = values.personal === stored ? "Personal key saved in this browser." : "A previous personal key is saved in this browser.";
    el("credential-status").textContent = mode === "personal" ? message || (stored ? saved : "") : "";
  }
  function render() {
    const personal = mode === "personal";
    el("personal-options").hidden = !personal;
    el("credential-label").textContent = personal ? "Personal OpenAI API key" : "Project access code";
    el("api-notice").textContent = personal
      ? "The analysis service uses your OpenAI account. Only remember a key on a trusted device. Other pages on " + location.host + " can access saved site data."
      : "The project pays for requests made with its team access code.";
    field.value = values[mode];
    field.removeAttribute("aria-invalid");
    renderStorage();
  }

  const ready = loadPersonalKey(endpoint).then(key => {
    if (forgottenElsewhere) return;
    stored = key;
    // Someone may already have typed a replacement or opted out during the read.
    if (stored && !personalEdited && !preferenceEdited) {
      values.personal = stored;
      remember.checked = true;
      if (mode === "personal") field.value = stored;
    }
    renderStorage();
  }).catch(error => {
    if (forgottenElsewhere) return;
    removalNeeded = error.code === "unreadable";
    remember.disabled = error.code === "unavailable";
    message = removalNeeded || remember.disabled ? error.message : "Saved personal access could not be read. You can still enter a key for this tab.";
    renderStorage();
  });
  let pending = ready;

  function changeStorage(value) {
    const ticket = ++revision;
    message = value ? "Saving your personal key." : "Removing saved personal access.";
    renderStorage();
    pending = pending.then(async () => {
      if (ticket !== revision) return;
      try {
        if (value) {
          if (value !== stored || removalNeeded) await savePersonalKey(value, endpoint);
          stored = value;
        } else {
          await forgetPersonalKey();
          stored = "";
          channel?.postMessage("forgotten");
        }
        removalNeeded = false;
        if (ticket === revision) message = value ? "" : "Saved personal key removed.";
      } catch {
        if (ticket !== revision) return;
        if (value) {
          remember.checked = false;
          message = "This browser could not remember the key. You can use it in this tab.";
        } else {
          removalNeeded = true;
          message = "Removal could not be confirmed. Use Forget saved key to try again.";
        }
      }
      if (ticket === revision) renderStorage();
    });
    return pending;
  }

  if (channel) channel.onmessage = event => {
    if (event.data !== "forgotten") return;
    forgottenElsewhere = true;
    revision++;
    if (values.personal === stored) {
      values.personal = "";
      if (mode === "personal") field.value = "";
    }
    stored = "";
    removalNeeded = false;
    remember.checked = false;
    message = "The saved personal key was removed in another tab.";
    renderStorage();
  };

  field.addEventListener("input", () => {
    values[mode] = field.value;
    if (mode === "personal") personalEdited = true;
    field.removeAttribute("aria-invalid");
  });
  field.addEventListener("change", () => {
    if (mode !== "personal" || !remember.checked) return;
    const value = field.value.trim();
    if (!value) remember.checked = false;
    changeStorage(value);
  });
  remember.addEventListener("change", () => {
    preferenceEdited = true;
    if (mode !== "personal") return;
    const value = field.value.trim();
    if (!remember.checked || value) changeStorage(remember.checked ? value : "");
  });
  forget.addEventListener("click", () => {
    preferenceEdited = true;
    remember.checked = false;
    values.personal = "";
    if (mode === "personal") field.value = "";
    changeStorage("");
  });
  for (const radio of radios) radio.addEventListener("change", () => {
    if (!radio.checked) return;
    values[mode] = field.value;
    mode = radio.value;
    render();
  });

  render();
  return async function credentials() {
    const submittedMode = mode, submittedValue = field.value.trim();
    const restore = submittedMode === "personal" && !personalEdited && !preferenceEdited;
    await ready;
    const key = submittedValue || (restore ? values.personal.trim() : "");
    if (submittedMode === "personal" && mode === "personal" && remember.checked && key && key === field.value.trim()) {
      await changeStorage(key);
    } else {
      await pending;
    }
    return {mode:submittedMode, key, endpoint};
  };
}
