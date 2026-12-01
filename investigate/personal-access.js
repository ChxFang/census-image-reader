// The browser origin is the access boundary. Other apps served from the same
// origin can use this key. Only call savePersonalKey after a personal opt-in.
export const PERSONAL_ANALYSIS_URL = "https://census-image-reader.fangchx-1993-dba.workers.dev";
const databaseName = "census-records-personal-access-v1";
const storeName = "personal";
const associatedData = new TextEncoder().encode("census-records:personal:v1:" + PERSONAL_ANALYSIS_URL);

function requireEndpoint(endpoint) {
  if (endpoint !== PERSONAL_ANALYSIS_URL && endpoint !== PERSONAL_ANALYSIS_URL + "/") {
    throw Object.assign(new Error("A remembered key is available only for this reader's analysis service."), {code:"unavailable"});
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(new Error("This browser could not open saved personal access."));
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Another tab is using saved personal access. Close that tab and try again."));
    };
  });
}

async function transaction(mode, action) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = action(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(new Error("Personal access could not be read or changed in this browser."));
    });
  } finally {
    db.close();
  }
}

// Serialize writes, reads and forgetting, including between tabs. A slow save
// must finish before a subsequent Forget can delete its encryption key.
function withAccess(action) {
  if (!globalThis.isSecureContext || !globalThis.crypto?.subtle || !globalThis.indexedDB || !globalThis.navigator?.locks) {
    throw Object.assign(new Error("Remembering a key is unavailable in this browser. You can enter it for this session."), {code:"unavailable"});
  }
  return navigator.locks.request(databaseName, action);
}

export async function loadPersonalKey(endpoint = PERSONAL_ANALYSIS_URL) {
  requireEndpoint(endpoint);
  return withAccess(async () => {
    const record = await transaction("readonly", store => store.get(PERSONAL_ANALYSIS_URL));
    if (!record) return "";
    try {
      if (record.key.extractable || record.key.algorithm.name !== "AES-GCM") throw new Error();
      const plain = new Uint8Array(await crypto.subtle.decrypt(
        {name:"AES-GCM", iv:record.iv, additionalData:associatedData}, record.key, record.ciphertext
      ));
      try { return new TextDecoder("utf-8", {fatal:true}).decode(plain); }
      finally { plain.fill(0); }
    } catch {
      throw Object.assign(new Error("The remembered key could not be opened. Forget it and enter your key again."), {code:"unreadable"});
    }
  });
}

export async function savePersonalKey(key, endpoint = PERSONAL_ANALYSIS_URL) {
  requireEndpoint(endpoint);
  if (typeof key !== "string" || !key.trim()) throw new Error("Enter your personal OpenAI API key first.");
  return withAccess(async () => {
    const wrappingKey = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, false, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(key.trim());
    try {
      const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:associatedData}, wrappingKey, plain);
      await transaction("readwrite", store => store.put({key:wrappingKey, iv, ciphertext}, PERSONAL_ANALYSIS_URL));
    } finally {
      plain.fill(0);
    }
  });
}

export async function forgetPersonalKey() {
  return withAccess(async () => {
    await transaction("readwrite", store => store.delete(PERSONAL_ANALYSIS_URL));
  });
}
