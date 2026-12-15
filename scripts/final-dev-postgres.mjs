import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const requiredPrograms = ["initdb", "postgres", "pg_ctl", "psql", "createdb", "pgbench", "pg_dump"];
const address = "127.0.0.1";

async function unusedPort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, address, () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolvePort(port));
    });
  });
}

export function assertNativeIdentity(value, token, dataDirectory) {
  const [reportedToken, reportedPath] = value.trim().split("|");
  if (reportedToken !== token || !reportedPath || resolve(reportedPath) !== resolve(dataDirectory)) {
    throw new Error("The loopback server is not the disposable PostgreSQL cluster created for this run.");
  }
}

export async function connectNative(binDirectory, run) {
  if (!isAbsolute(binDirectory)) throw new Error("--pg-bin requires an absolute PostgreSQL bin path.");
  const windows = process.platform === "win32";
  const binary = program => join(binDirectory, program + (windows ? ".exe" : ""));
  for (const program of requiredPrograms) {
    const info = await stat(binary(program)).catch(() => null);
    if (!info?.isFile()) throw new Error(`Missing native PostgreSQL program: ${binary(program)}`);
  }

  const workspace = await mkdtemp(join(tmpdir(), "alghazi-final-"));
  const data = join(workspace, "data");
  const token = randomBytes(16).toString("hex");
  const password = randomBytes(32).toString("hex");
  const passwordFile = join(workspace, "initdb-password");
  const port = await unusedPort();
  const connection = ["-h", address, "-p", String(port), "-U", "postgres"];
  // Do not inherit any production connection defaults or use a saved pgpass file.
  const env = {
    PATH: binDirectory,
    ...(windows ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec } : {}),
    PGPASSFILE: join(workspace, "unused.pgpass"),
    PGCLIENTENCODING: "UTF8",
    PGCONNECT_TIMEOUT: "3",
    PGPASSWORD: password,
  };
  const exec = ([program, ...args], options) => run(binary(program), args, { ...options, env });
  const sql = (database, input) => exec(["psql", "-X", "-w", ...connection,
    "-v", "ON_ERROR_STOP=1", "-A", "-t", "-d", database], { input });
  const stop = () => exec(["pg_ctl", "-D", data, "-w", "-m", "fast", "stop"]);

  await writeFile(passwordFile, password + "\n", { mode: 0o600, flag: "wx" });
  try {
    await exec(["initdb", "-D", data, "-U", "postgres", "--no-locale", "--encoding=UTF8",
      "--auth=scram-sha-256", "--pwfile", passwordFile]);
  } finally {
    await writeFile(passwordFile, "");
  }
  try {
    // On Windows, postgres can inherit pg_ctl's pipes and keep them open after pg_ctl exits.
    await exec(["pg_ctl", "-D", data, "-l", join(workspace, "postgres.log"), "-w", "start", "-o",
      `-h ${address} -p ${port} -c max_connections=230 -c alghazi_final.run=${token}`],
    { detachedOutput: true });
    const proof = await sql("postgres", "select current_setting('alghazi_final.run',true)||'|'||current_setting('data_directory');");
    assertNativeIdentity(proof.stdout, token, data);
  } catch (error) {
    // pg_ctl always targets this fresh data directory, even if the port is taken.
    await stop().catch(() => {});
    throw error;
  }

  return {
    id: data, workspace, connection, exec, sql, stop,
    create: (database, template) => exec(["createdb", "-w", ...connection,
      ...(template ? ["-T", template] : []), database]),
    writeText: (file, input) => writeFile(file, input, { flag: "wx" }),
    readText: file => readFile(file, "utf8"),
    async readLogs(prefix) {
      const directory = dirname(prefix);
      const stem = basename(prefix) + ".";
      const logs = (await readdir(directory)).filter(file => file.startsWith(stem) && /^\d+(\.\d+)?$/.test(file.slice(stem.length)));
      return (await Promise.all(logs.map(file => readFile(join(directory, file), "utf8")))).join("\n");
    },
  };
}
