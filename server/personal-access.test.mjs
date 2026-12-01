import assert from "node:assert/strict";
import test from "node:test";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {existsSync} from "node:fs";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";

// CHROME_BIN can select an installed Chromium browser. The test uses its own
// disposable profile and a loopback origin. No analysis service is contacted.
const chrome = [
  process.env.CHROME_BIN, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  join(process.env.ProgramFiles || "C:/Program Files", "Google/Chrome/Application/chrome.exe")
].find(p => p && existsSync(p));

const fixture = `<!doctype html><script type="module">
import {loadPersonalKey, savePersonalKey, forgetPersonalKey} from "/personal-access.js";
const stage = sessionStorage.stage || "first";
const check = (value, message) => { if (!value) throw new Error(message); };
const rejected = async promise => { try { await promise; return false; } catch { return true; } };
async function stored() {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("census-records-personal-access-v1");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const r = db.transaction("personal").objectStore("personal").getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally { db.close(); }
}
try {
  if (stage === "first") {
    check(await loadPersonalKey() === "", "Expected a fresh browser profile.");
    check(await rejected(savePersonalKey(" ")), "Empty credential accepted.");
    check(await rejected(savePersonalKey("fixture", "https://example.org")), "Wrong host accepted.");
    await savePersonalKey("synthetic fixture for the browser test");
    sessionStorage.stage = "reload";
    location.reload();
  } else if (stage === "reload") {
    check(await loadPersonalKey() === "synthetic fixture for the browser test", "Key missing after reload.");
    check(await rejected(loadPersonalKey("https://example.org")), "Loaded key for another host.");
    const [record] = await stored();
    check(record.key instanceof CryptoKey && !record.key.extractable && record.key.algorithm.name === "AES-GCM", "Expected a nonextractable AES key.");
    check(await rejected(crypto.subtle.exportKey("raw", record.key)), "Encryption key was exportable.");
    check(record.iv.byteLength === 12 && record.ciphertext instanceof ArrayBuffer, "Expected encrypted bytes and a nonce.");
    check(!new TextDecoder().decode(record.ciphertext).includes("synthetic fixture"), "Plaintext found in the record.");
    check(localStorage.length === 0 && Object.keys(sessionStorage).join() === "stage", "Unexpected Web Storage records.");
    await savePersonalKey("replacement fixture");
    check(await loadPersonalKey() === "replacement fixture", "Replacing the credential failed.");
    await Promise.all([savePersonalKey("interleaved fixture"), forgetPersonalKey()]);
    check((await stored()).length === 0, "Forget left credential data behind.");
    sessionStorage.stage = "forgotten";
    location.reload();
  } else {
    check(await loadPersonalKey() === "", "Credential restored after forgetting.");
    await forgetPersonalKey();
    location.assign("/controls");
  }
} catch (error) {
  await fetch("/finished", {method:"POST", body:"(" + stage + ") " + error.message});
}
</script>`;

const controlsProbe = `<script type="module">
import {accessControls} from "/access-controls.js";
import {loadPersonalKey, savePersonalKey, PERSONAL_ANALYSIS_URL} from "/personal-access.js";
const credentials = accessControls(PERSONAL_ANALYSIS_URL);
window.testCredentials = credentials;
const field = document.querySelector("#credential"), remember = document.querySelector("#remember-personal"), forget = document.querySelector("#forget-personal");
const check = (value, text) => { if (!value) throw new Error(text); };
function type(text) { field.value = text; field.dispatchEvent(new Event("input")); }
const select = mode => document.querySelector('input[name=mode][value='+mode+']').click();
const stage = sessionStorage.controlsStage || "initial";
if (location.pathname !== "/peer") {
 try {
  if (stage === "initial") {
    await credentials();
    check(!remember.checked && !field.value && forget.hidden, "Unexpected initial UI consent.");
    type("personal session fixture");
    check((await credentials()).key === "personal session fixture", "Personal key lost between actions.");
    check(!await loadPersonalKey(), "Personal key persisted without opt-in.");
    select("project"); type("team fixture");
    check((await credentials()).key === "team fixture", "Expected independent team code.");
    check(!await loadPersonalKey(), "Team code persisted.");
    select("personal");
    check(field.value === "personal session fixture", "Wrong credential when switching back.");
    remember.click();
    check((await credentials()).mode === "personal" && await loadPersonalKey() === field.value, "Opt-in did not save.");
    select("project"); check(field.value === "team fixture", "Switching lost team code.");
    sessionStorage.controlsStage = "restore"; location.reload();
  } else if (stage === "restore") {
    check((await credentials()).key === "personal session fixture" && remember.checked && !forget.hidden, "Saved key did not restore in the UI.");
    check(document.querySelector("#api-notice").textContent.includes(location.host), "Missing shared-origin disclosure.");
    select("project"); check(!field.value, "Team code restored on fresh navigation."); select("personal");
    remember.click(); await credentials();
    check(!await loadPersonalKey() && field.value === "personal session fixture", "Opt-out failed or cleared the session input.");
    remember.click(); await credentials();
    const peer=document.createElement("iframe"); peer.src="/peer";
    const loaded=new Promise(done=>peer.onload=done); document.body.append(peer); await loaded;
    check((await peer.contentWindow.testCredentials()).key === "personal session fixture", "Second tab failed to restore.");
    forget.click(); await credentials();
    check(!field.value && !remember.checked && !await loadPersonalKey(), "Explicit Forget failed.");
    for (let i=0; i<100 && peer.contentDocument.querySelector("#credential").value; i++) await new Promise(done=>setTimeout(done,10));
    check(!peer.contentDocument.querySelector("#credential").value, "Another open tab retained the forgotten key.");
    peer.remove();
    await savePersonalKey("original fixture");
    sessionStorage.controlsStage="early-input"; location.reload();
  } else if (stage === "early-input") {
    type("replacement session fixture"); // Before async IndexedDB read has settled.
    check((await credentials()).key === "replacement session fixture" && !remember.checked, "Early typing was overwritten or silently opted in.");
    check(await loadPersonalKey() === "original fixture", "Original record was overwritten without consent.");
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("census-records-personal-access-v1");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction("personal","readwrite");tx.objectStore("personal").put({key:null},PERSONAL_ANALYSIS_URL);tx.oncomplete=resolve;tx.onabort=reject;});db.close();
    sessionStorage.controlsStage="damaged"; location.reload();
  } else {
    await credentials();
    check(!field.value && !forget.hidden && /could not be opened/.test(document.querySelector("#credential-status").textContent), "Damaged credential cannot be recovered.");
    forget.click(); await credentials(); check(!await loadPersonalKey() && forget.hidden, "Damaged credential was not erased.");
    await fetch("/finished", {method:"POST",body:"ok"});
  }
 } catch (error) {await fetch("/finished",{method:"POST",body:"(controls "+stage+") "+error.message});}
}
</script>`;

test("personal access survives refresh, binds to the fixed worker, and stays forgotten after reload", {
  skip: !chrome && "Set CHROME_BIN to a Chromium executable."
}, async () => {
  const [source, controls, html] = await Promise.all(["personal-access.js", "access-controls.js", "index.html"]
    .map(name=>readFile(new URL("../investigate/"+name, import.meta.url), "utf8")));
  const controlsPage = html.replace(/<script type="module" src="viewer\.js[^"]*"><\/script>/, () => controlsProbe);
  const profile = await mkdtemp(join(tmpdir(), "census-personal-access-test-"));
  const completed = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    if (req.url === "/finished" && req.method === "POST") {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      res.writeHead(204).end();
      completed.resolve(Buffer.concat(parts).toString());
    } else if (req.url === "/personal-access.js") {
      res.writeHead(200, {"Content-Type":"text/javascript"}).end(source);
    } else if (req.url === "/access-controls.js") {
      res.writeHead(200, {"Content-Type":"text/javascript"}).end(controls);
    } else if (req.url === "/controls" || req.url === "/peer") {
      res.writeHead(200, {"Content-Type":"text/html"}).end(controlsPage);
    } else if (req.url === "/") {
      res.writeHead(200, {"Content-Type":"text/html"}).end(fixture);
    } else {
      res.writeHead(404).end();
    }
  });
  const timeout = setTimeout(() => completed.reject(new Error("Browser access test timed out.")), 30000);
  let browser, exit;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    browser = spawn(chrome, ["--headless=new", "--disable-background-networking", "--disable-gpu", "--no-first-run",
      ...(process.env.CHROME_TEST_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
      "--disable-default-apps", "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port + "/"
    ], {stdio:"ignore", windowsHide:true});
    exit = once(browser, "exit");
    exit.then(() => completed.reject(new Error("Chromium exited before completing the browser test.")), completed.reject);
    assert.equal(await completed.promise, "ok");
  } finally {
    clearTimeout(timeout);
    if (browser) { browser.kill(); await exit.catch(() => {}); }
    server.closeAllConnections();
    server.close();
    await rm(profile, {recursive:true, force:true, maxRetries:6, retryDelay:150});
  }
});
