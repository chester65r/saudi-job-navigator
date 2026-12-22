const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const { initializeApp, deleteApp } = require("firebase/app");
const {
  connectFirestoreEmulator,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} = require("firebase/firestore");

const firebaseConfig = JSON.parse(fs.readFileSync("./firebase.json", "utf8"));
const firestoreConfigs = Array.isArray(firebaseConfig.firestore)
  ? firebaseConfig.firestore
  : [firebaseConfig.firestore];
if (
  firestoreConfigs.length !== 1 ||
  !firestoreConfigs[0]?.database ||
  firestoreConfigs[0].database === "(default)"
) {
  throw new Error(
    "Firestore rules tests require exactly one explicitly named database in firebase.json; refusing to substitute (default).",
  );
}
const DATABASE_ID = firestoreConfigs[0].database;
const androidConfig = fs.readFileSync(
  "./app/src/main/res/values/firebase_applet_config.xml",
  "utf8",
);
const androidDatabase = androidConfig.match(
  /<string name="firestore_database_id"[^>]*>([^<]+)<\/string>/,
)?.[1];
if (androidDatabase !== DATABASE_ID) {
  throw new Error(
    `Firebase emulator database ${DATABASE_ID} does not match Android database ${androidDatabase || "(missing)"}.`,
  );
}
const rules = fs.readFileSync("./firestore.rules", "utf8");

let testEnv;
const apps = new Map();
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function createFirestore(mockUserToken) {
  const app = initializeApp({ projectId: PROJECT_ID }, `firestore-rules-${apps.size}`);
  const db = getFirestore(app, DATABASE_ID);
  apps.set(db, app);
  connectFirestoreEmulator(
    db,
    emulatorHost,
    emulatorPort,
    mockUserToken === undefined ? {} : { mockUserToken },
  );
  return db;
}

function createAuthenticatedFirestore(uid) {
  return createFirestore({ sub: uid, user_id: uid });
}

async function destroyFirestore(db) {
  const app = apps.get(db);
  if (app) {
    apps.delete(db);
    await deleteApp(app);
  }
}

async function withSecurityRulesDisabled(callback) {
  // Modular Firestore passes a string mockUserToken through verbatim. Raw
  // "owner" is the emulator's rules-bypass credential, matching the special
  // value used by rules-unit-testing; object mock tokens are ordinary users.
  const adminDb = createFirestore("owner");
  try {
    await callback(adminDb);
  } finally {
    await destroyFirestore(adminDb);
  }
}

function userDocument(db, uid) {
  return doc(db, "users", uid);
}

function applicationsCollection(db, uid) {
  return collection(db, "users", uid, "applications");
}

function applicationDocument(db, uid, applicationId) {
  return doc(db, "users", uid, "applications", applicationId);
}

before(async () => {
  console.log(`[firestore] Rules target: project=${PROJECT_ID}, database=${DATABASE_ID}`);
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  try {
    for (const db of [...apps.keys()]) {
      await destroyFirestore(db);
    }
  } finally {
    if (testEnv) {
      await testEnv.cleanup();
    }
  }
});

beforeEach(async () => {
  if (!testEnv) {
    return;
  }
  // @firebase/rules-unit-testing@6 clearFirestore() hardcodes (default), so
  // clear the explicitly selected named database instead.
  const url = new URL(
    `http://${emulatorHost}:${emulatorPort}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(DATABASE_ID)}/documents`,
  );
  const response = await fetch(url, { method: "DELETE" });
  if (!response.ok) {
    throw new Error(
      `Could not clear named Firestore database ${DATABASE_ID}: ${response.status} ${await response.text()}`,
    );
  }
});

test("Unauthenticated user cannot read or write profiles or applications", async () => {
  const unauthDb = createFirestore();
  await assertFails(getDoc(userDocument(unauthDb, ALICE_UID)));
  await assertFails(getDocs(applicationsCollection(unauthDb, ALICE_UID)));
  await assertFails(
    setDoc(applicationDocument(unauthDb, ALICE_UID, "app_1"), {
      userId: ALICE_UID,
      role: "Sales Specialist",
      source: "Indeed",
      company: "",
      url: "https://sa.indeed.com/jobs?q=Sales",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    }),
  );
});

test("Authenticated owner can create, update, and delete own profile, and list is blocked", async () => {
  const aliceDb = createAuthenticatedFirestore(ALICE_UID);
  const created = new Date(Date.now() - 5000);

  await assertSucceeds(
    setDoc(userDocument(aliceDb, ALICE_UID), {
      userId: ALICE_UID,
      name: "Test User",
      phone: "TEST_PHONE",
      email: "test@example.invalid",
      linkedin: "",
      city: "Jeddah",
      customRoles: ["Enterprise AE"],
      createdAt: created,
      updatedAt: created,
    }),
  );

  await assertSucceeds(getDoc(userDocument(aliceDb, ALICE_UID)));
  await assertFails(getDocs(collection(aliceDb, "users")));

  // Valid partial update including recommendation preferences
  await assertSucceeds(
    updateDoc(userDocument(aliceDb, ALICE_UID), {
      city: "Riyadh",
      linkedin: "https://www.linkedin.com/in/alice",
      cvSummary: "7 years in B2B SaaS and Telecom sales across Saudi Arabia.",
      dailyGoalTarget: 6,
      recommendationLang: "bilingual",
      updatedAt: new Date(Date.now() - 1000),
    }),
  );

  // Reject invalid dailyGoalTarget and recommendationLang
  await assertFails(
    updateDoc(userDocument(aliceDb, ALICE_UID), {
      dailyGoalTarget: 100,
      updatedAt: new Date(Date.now() - 800),
    }),
  );
  await assertFails(
    updateDoc(userDocument(aliceDb, ALICE_UID), {
      recommendationLang: "fr",
      updatedAt: new Date(Date.now() - 700),
    }),
  );

  // Reject immutable createdAt mutation
  await assertFails(
    updateDoc(userDocument(aliceDb, ALICE_UID), {
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    }),
  );
});

test("Rules reject malformed list entries and unsafe URLs, not only the first item", async () => {
  const aliceDb = createAuthenticatedFirestore(ALICE_UID);
  const ts = new Date(Date.now() - 1000);
  await assertFails(
    setDoc(userDocument(aliceDb, ALICE_UID), {
      userId: ALICE_UID,
      name: "Test User",
      phone: "",
      email: "test@example.invalid",
      linkedin: "",
      city: "Jeddah",
      customRoles: ["Valid role", 42],
      createdAt: ts,
      updatedAt: ts,
    }),
  );

  for (const url of [
    "javascript:alert(1)",
    "https://user@example.com/job",
    "http://example.com/job",
    "HTTPS://example.com/job",
    "https://.example.com/job",
    "https://example..com/job",
    "https://-example.com/job",
    "https://example.com:444/job",
    "https://127.0.0.1/job",
    "https://localhost/job",
  ]) {
    await assertFails(
      setDoc(applicationDocument(aliceDb, ALICE_UID, "unsafe_url"), {
        userId: ALICE_UID,
        role: "Engineer",
        source: "Manual",
        company: "",
        url,
        email: "",
        phone: "",
        status: "opened",
        notes: "",
        createdAt: ts,
        updatedAt: ts,
      }),
    );
  }
});

test("Authenticated owner can create, list, update status/contact, and delete own applications", async () => {
  const aliceDb = createAuthenticatedFirestore(ALICE_UID);
  const created = new Date(Date.now() - 10000);
  const appsCol = applicationsCollection(aliceDb, ALICE_UID);

  // The app always supplies the owner-field constraint required by list rules.
  await assertSucceeds(
    getDocs(query(appsCol, where("userId", "==", ALICE_UID), orderBy("createdAt", "desc"))),
  );
  await assertFails(getDocs(query(appsCol, orderBy("createdAt", "desc"))));

  // Create matching Kotlin payload (no @DocumentId `id` field)
  await assertSucceeds(
    setDoc(applicationDocument(aliceDb, ALICE_UID, "app_1"), {
      userId: ALICE_UID,
      role: "Sales Specialist",
      source: "LinkedIn",
      company: "",
      url: "https://www.linkedin.com:443/jobs/search/?keywords=Sales%20Specialist",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: created,
      updatedAt: created,
    }),
  );

  // Status-only partial update
  await assertSucceeds(
    updateDoc(applicationDocument(aliceDb, ALICE_UID, "app_1"), {
      status: "contacted",
      updatedAt: new Date(Date.now() - 1000),
    }),
  );

  // Contact-only partial update
  await assertSucceeds(
    updateDoc(applicationDocument(aliceDb, ALICE_UID, "app_1"), {
      email: "hr@company.sa",
      phone: "+966500000000",
      updatedAt: new Date(Date.now() - 500),
    }),
  );

  // Reject ghost field / @DocumentId `id` field
  await assertFails(
    setDoc(applicationDocument(aliceDb, ALICE_UID, "app_2"), {
      id: "app_2",
      userId: ALICE_UID,
      role: "Engineer",
      source: "Indeed",
      company: "",
      url: "https://sa.indeed.com",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: created,
      updatedAt: created,
    }),
  );

  // Reject invalid status value
  await assertFails(
    updateDoc(applicationDocument(aliceDb, ALICE_UID, "app_1"), {
      status: "hired_invalid",
      updatedAt: new Date(Date.now() - 100),
    }),
  );

  // Reject future timestamp
  await assertFails(
    setDoc(applicationDocument(aliceDb, ALICE_UID, "app_3"), {
      userId: ALICE_UID,
      role: "Engineer",
      source: "Bayt",
      company: "",
      url: "https://www.bayt.com",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    }),
  );

  await assertSucceeds(deleteDoc(applicationDocument(aliceDb, ALICE_UID, "app_1")));
});

test("Owner existence checks can read nonexistent documents before transactional creates", async () => {
  const aliceDb = createAuthenticatedFirestore(ALICE_UID);
  await assertSucceeds(getDoc(userDocument(aliceDb, ALICE_UID)));
  await assertSucceeds(getDoc(applicationDocument(aliceDb, ALICE_UID, "new_app")));
});

test("Single-document reads reject mismatched ownership fields", async () => {
  await withSecurityRulesDisabled(async (adminDb) => {
    const ts = new Date(Date.now() - 10000);
    await setDoc(userDocument(adminDb, ALICE_UID), {
      userId: BOB_UID,
      name: "Mismatched",
      phone: "",
      email: "mismatch@example.invalid",
      linkedin: "",
      city: "Jeddah",
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(applicationDocument(adminDb, ALICE_UID, "mismatch"), {
      userId: BOB_UID,
      role: "Engineer",
      source: "Manual",
      company: "",
      url: "",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const aliceDb = createAuthenticatedFirestore(ALICE_UID);
  await assertFails(getDoc(userDocument(aliceDb, ALICE_UID)));
  await assertFails(getDoc(applicationDocument(aliceDb, ALICE_UID, "mismatch")));
  await assertFails(deleteDoc(applicationDocument(aliceDb, ALICE_UID, "mismatch")));
  // A constrained query cannot return the Bob-owned field value, so it is safe.
  await assertSucceeds(
    getDocs(query(applicationsCollection(aliceDb, ALICE_UID), where("userId", "==", ALICE_UID))),
  );
  // An unconstrained list could expose that mismatched legacy document.
  await assertFails(getDocs(applicationsCollection(aliceDb, ALICE_UID)));
});

test("Cross-user isolation prevents Bob from reading or modifying Alice's data", async () => {
  await withSecurityRulesDisabled(async (adminDb) => {
    const ts = new Date(Date.now() - 10000);
    await setDoc(userDocument(adminDb, ALICE_UID), {
      userId: ALICE_UID,
      name: "Alice",
      phone: "+966500000001",
      email: "alice@example.com",
      linkedin: "",
      city: "Jeddah",
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(applicationDocument(adminDb, ALICE_UID, "alice_app"), {
      userId: ALICE_UID,
      role: "Account Executive",
      source: "Google",
      company: "Acme KSA",
      url: "https://google.com",
      email: "jobs@acme.sa",
      phone: "",
      status: "applied",
      notes: "",
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const bobDb = createAuthenticatedFirestore(BOB_UID);
  await assertFails(getDoc(userDocument(bobDb, ALICE_UID)));
  await assertFails(getDocs(applicationsCollection(bobDb, ALICE_UID)));
  await assertFails(getDoc(applicationDocument(bobDb, ALICE_UID, "alice_app")));
  await assertFails(
    updateDoc(applicationDocument(bobDb, ALICE_UID, "alice_app"), {
      status: "rejected",
      updatedAt: new Date(Date.now() - 500),
    }),
  );
  await assertFails(deleteDoc(applicationDocument(bobDb, ALICE_UID, "alice_app")));
});
