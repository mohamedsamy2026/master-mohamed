
import { createClient } from "@supabase/supabase-js";
import readline from "node:readline/promises";
import process from "node:process";

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_ANON_KEY;

if (!url || !key) {
  console.error("FAIL: Supabase environment variables are missing.");
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const client = () =>
  createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

let failures = 0;

function check(title, passed) {
  console.log(`${passed ? "PASS" : "FAIL"}: ${title}`);
  if (!passed) failures++;
}

async function login(label) {
  console.log(`\n--- ${label} ---`);

  const email = (await rl.question("Email: ")).trim();
  const password = await rl.question("Password: ");

  const supabase = client();

  const { data, error } =
    await supabase.auth.signInWithPassword({
      email,
      password,
    });

if (error || !data.user) {
  console.log("AUTH ERROR:", {
    message: error?.message ?? "No user returned",
    status: error?.status ?? null,
    code: error?.code ?? null,
  });

  throw new Error(`${label}: Login failed`);
}

  console.log(`${label}: Logged in successfully`);

  return {
    supabase,
    id: data.user.id,
  };
}

async function queryProfiles(supabase, id) {
  return supabase
    .from("profiles")
    .select("id,role,grade_id")
    .eq("id", id);
}

async function run() {
  const student1 = await login("Student 1");
  const student2 = await login("Student 2");

  check(
    "Students have different accounts",
    student1.id !== student2.id
  );

  if (student1.id === student2.id) return;

  for (const [owner, other, label] of [
    [student1, student2, "Student 1"],
    [student2, student1, "Student 2"],
  ]) {
    const own = await queryProfiles(
      owner.supabase,
      owner.id
    );

    check(
      `${label} can read own profile`,
      !own.error &&
        own.data?.length === 1 &&
        own.data[0].id === owner.id
    );

    check(
      `${label} has student role`,
      !own.error && own.data?.[0]?.role === "student"
    );

    const otherProfile = await queryProfiles(
      owner.supabase,
      other.id
    );

    check(
      `${label} cannot read other profile`,
      !otherProfile.error &&
        otherProfile.data?.length === 0
    );

    const allProfiles = await owner.supabase
      .from("profiles")
      .select("id");

    check(
      `${label} cannot list other profiles`,
      !allProfiles.error &&
        allProfiles.data.every(
          (row) => row.id === owner.id
        )
    );
  }

  await student1.supabase.auth.signOut({
    scope: "local",
  });

  await student2.supabase.auth.signOut({
    scope: "local",
  });
}

try {
  await run();
} catch (error) {
  failures++;
  console.error(
    "FAIL:",
    error instanceof Error ? error.message : String(error)
  );
} finally {
  rl.close();

  console.log("\n====================");

  if (failures === 0) {
    console.log("PASS: ALL READ TESTS PASSED");
  } else {
    console.log(`FAIL: ${failures} TEST(S) FAILED`);
  }

  console.log("====================");
  process.exitCode = failures ? 1 : 0;
}
