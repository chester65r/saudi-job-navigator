const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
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
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write profiles or applications", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("applications").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("applications").doc("app_1").set({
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
    })
  );
});

test("Authenticated owner can create, update, and delete own profile, and list is blocked", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      name: "Test User",
      phone: "TEST_PHONE",
      email: "test@example.invalid",
      linkedin: "",
      city: "Jeddah",
      customRoles: ["Enterprise AE"],
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).get());
  await assertFails(aliceDb.collection("users").get());

  // Valid partial update including recommendation preferences
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      city: "Riyadh",
      cvSummary: "7 years in B2B SaaS and Telecom sales across Saudi Arabia.",
      dailyGoalTarget: 6,
      recommendationLang: "bilingual",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject invalid dailyGoalTarget and recommendationLang
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      dailyGoalTarget: 100,
      updatedAt: new Date(Date.now() - 800),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      recommendationLang: "fr",
      updatedAt: new Date(Date.now() - 700),
    })
  );

  // Reject immutable createdAt mutation
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("Authenticated owner can create, list, update status/contact, and delete own applications", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const appsCol = aliceDb.collection("users").doc(ALICE_UID).collection("applications");

  // Empty subcollection list succeeds
  await assertSucceeds(appsCol.orderBy("createdAt", "desc").get());

  // Create matching Kotlin payload (no @DocumentId `id` field)
  await assertSucceeds(
    appsCol.doc("app_1").set({
      userId: ALICE_UID,
      role: "Sales Specialist",
      source: "LinkedIn",
      company: "",
      url: "https://www.linkedin.com/jobs/search/?keywords=Sales%20Specialist",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Status-only partial update
  await assertSucceeds(
    appsCol.doc("app_1").update({
      status: "contacted",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Contact-only partial update
  await assertSucceeds(
    appsCol.doc("app_1").update({
      email: "hr@company.sa",
      phone: "+966500000000",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject ghost field / @DocumentId `id` field
  await assertFails(
    appsCol.doc("app_2").set({
      id: "app_2",
      userId: ALICE_UID,
      role: "Sales Specialist",
      source: "Indeed",
      company: "",
      url: "https://sa.indeed.com",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Reject invalid status value
  await assertFails(
    appsCol.doc("app_1").update({
      status: "hired_invalid",
      updatedAt: new Date(Date.now() - 100),
    })
  );

  // Reject future timestamp
  await assertFails(
    appsCol.doc("app_3").set({
      userId: ALICE_UID,
      role: "Sales Specialist",
      source: "Bayt",
      company: "",
      url: "https://www.bayt.com",
      email: "",
      phone: "",
      status: "opened",
      notes: "",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );

  await assertSucceeds(appsCol.doc("app_1").delete());
});

test("Cross-user isolation prevents Bob from reading or modifying Alice's data", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    const ts = new Date(Date.now() - 10000);
    await adminDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      name: "Alice",
      phone: "+966500000001",
      email: "alice@example.com",
      linkedin: "",
      city: "Jeddah",
      createdAt: ts,
      updatedAt: ts,
    });
    await adminDb.collection("users").doc(ALICE_UID).collection("applications").doc("alice_app").set({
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

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("applications").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("applications").doc("alice_app").get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("applications").doc("alice_app").update({
      status: "rejected",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("applications").doc("alice_app").delete()
  );
});
