import { describe, expect, it } from "vitest";

import { workflowIssues } from "../src/repository/actions";
import { cvss3BaseScore } from "../src/repository/cvss";
import { dedupeDependencies, isLockfile, parseLockfile } from "../src/repository/dependencies";
import { advisoryFromOsv } from "../src/repository/osv";
import {
  composeIssues,
  dockerfileIssues,
  envFileIssues,
  findCodeIssues,
  isEnvFile,
} from "../src/repository/rules";
import { fillTemplate } from "../src/repository/scan";
import { findSecrets } from "../src/repository/secrets";
import { readTarGz } from "../src/repository/tar";
import { makeTarGz } from "./helpers/tar-writer";

const pairs = (deps: Array<{ name: string; version: string }>) =>
  deps.map((d) => `${d.name}@${d.version}`).sort();

describe("tar reader", () => {
  it("reads GitHub-style archives: commit, stripped paths, long names", async () => {
    const long = `${"deep/".repeat(25)}file.txt`;
    const archive = makeTarGz({ "a.txt": "hello", "src/b.js": "world", [long]: "long" });
    const seen: Record<string, string> = {};
    const result = await readTarGz(archive, {
      maxUncompressedBytes: 10_000_000,
      want: (e) => e.path !== "src/b.js",
      onFile: (e, data) => {
        seen[e.path] = data.toString();
      },
    });
    expect(result.commit).toBe("0123456789abcdef0123456789abcdef01234567");
    expect(result.truncated).toBe(false);
    expect(result.error).toBeUndefined();
    expect(seen).toEqual({ "a.txt": "hello", [long]: "long" });

    const gnu = makeTarGz({ [long]: "gnu" }, { longNames: "gnu" });
    const names: string[] = [];
    await readTarGz(gnu, {
      maxUncompressedBytes: 1e7,
      want: () => true,
      onFile: (e) => names.push(e.path),
    });
    expect(names).toEqual([long]);
  });

  it("reports a cut-off download as truncated and keeps what it read", async () => {
    const archive = makeTarGz({
      "first.txt": "x".repeat(5_000),
      "second.txt": Buffer.alloc(300_000, 7),
    });
    const cut = archive.subarray(0, Math.floor(archive.length * 0.6));
    const names: string[] = [];
    const result = await readTarGz(cut, {
      maxUncompressedBytes: 1e7,
      want: () => true,
      onFile: (e) => names.push(e.path),
    });
    expect(result.truncated).toBe(true);
    expect(names).toContain("first.txt");
  });

  it("rejects data that isn't a tar.gz", async () => {
    const result = await readTarGz(Buffer.from("<html>not found</html>"), {
      maxUncompressedBytes: 1e6,
      want: () => true,
      onFile: () => undefined,
    });
    expect(result.error).toBeDefined();
    expect(result.files).toBe(0);
  });
});

describe("lockfile parsers", () => {
  it("npm package-lock v3 and v1", () => {
    const v3 = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app", version: "1.0.0" },
        "node_modules/lodash": { version: "4.17.15" },
        "node_modules/@babel/core": { version: "7.20.0", dev: true },
        "node_modules/a/node_modules/lodash": { version: "3.10.1" },
        "packages/web": { version: "0.0.0" },
        "node_modules/web": { link: true },
      },
    });
    expect(pairs(parseLockfile("package-lock.json", v3))).toEqual([
      "@babel/core@7.20.0",
      "lodash@3.10.1",
      "lodash@4.17.15",
    ]);
    const v1 = JSON.stringify({
      lockfileVersion: 1,
      dependencies: { minimist: { version: "0.0.8", dependencies: { x: { version: "1.0.0" } } } },
    });
    expect(pairs(parseLockfile("npm-shrinkwrap.json", v1))).toEqual(["minimist@0.0.8", "x@1.0.0"]);
  });

  it("yarn classic and berry", () => {
    const classic = `# yarn lockfile v1\n\n"@types/node@^18.0.0", "@types/node@^18.1.0":\n  version "18.11.9"\n  resolved "https://registry.yarnpkg.com/@types/node/-/node-18.11.9.tgz"\n\nlodash@^4.17.0:\n  version "4.17.20"\n  dependencies:\n    foo "^1.0.0"\n`;
    expect(pairs(parseLockfile("yarn.lock", classic))).toEqual([
      "@types/node@18.11.9",
      "lodash@4.17.20",
    ]);
    const berry = `__metadata:\n  version: 6\n\n"lodash@npm:^4.17.0":\n  version: 4.17.21\n  resolution: "lodash@npm:4.17.21"\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "app@workspace:."\n`;
    expect(pairs(parseLockfile("yarn.lock", berry))).toEqual(["lodash@4.17.21"]);
  });

  it("pnpm v5, v6 and v9", () => {
    const v5 = `lockfileVersion: 5.4\n\npackages:\n\n  /lodash/4.17.15:\n    resolution: {integrity: sha512-x}\n\n  /@vue/shared/3.2.0_vue@3.2.0:\n    dev: false\n`;
    expect(pairs(parseLockfile("pnpm-lock.yaml", v5))).toEqual([
      "@vue/shared@3.2.0",
      "lodash@4.17.15",
    ]);
    const v6 = `lockfileVersion: '6.0'\n\npackages:\n\n  /lodash@4.17.15:\n    resolution: {integrity: sha512-x}\n\n  /@vue/shared@3.2.0(vue@3.2.0):\n    dev: false\n`;
    expect(pairs(parseLockfile("pnpm-lock.yaml", v6))).toEqual([
      "@vue/shared@3.2.0",
      "lodash@4.17.15",
    ]);
    const v9 = `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies: {}\n\npackages:\n\n  lodash@4.17.15:\n    resolution: {integrity: sha512-x}\n\n  '@vue/shared@3.2.0':\n    resolution: {integrity: sha512-y}\n\nsnapshots:\n\n  lodash@4.17.15: {}\n`;
    expect(pairs(parseLockfile("pnpm-lock.yaml", v9))).toEqual([
      "@vue/shared@3.2.0",
      "lodash@4.17.15",
    ]);
  });

  it("Python, Ruby, Rust, Go, PHP and .NET", () => {
    expect(
      pairs(
        parseLockfile(
          "requirements.txt",
          "Django==3.2.0 # web\nrequests[socks]==2.25.0 ; python_version > '3'\nflask>=2\n-r other.txt\n",
        ),
      ),
    ).toEqual(["django@3.2.0", "requests@2.25.0"]);
    expect(isLockfile("requirements-dev.txt")).toBe(true);
    expect(
      pairs(
        parseLockfile(
          "Pipfile.lock",
          JSON.stringify({
            default: { jinja2: { version: "==2.10" } },
            develop: { pytest: { version: "==6.0.0" } },
          }),
        ),
      ),
    ).toEqual(["jinja2@2.10", "pytest@6.0.0"]);
    expect(
      pairs(
        parseLockfile(
          "poetry.lock",
          `[[package]]\nname = "PyYAML"\nversion = "5.3"\n\n[package.dependencies]\nx = "*"\n\n[[package]]\nname = "urllib3"\nversion = "1.26.0"\n`,
        ),
      ),
    ).toEqual(["pyyaml@5.3", "urllib3@1.26.0"]);
    expect(
      pairs(
        parseLockfile(
          "uv.lock",
          `[[package]]\nname = "my-app"\nversion = "0.1.0"\nsource = { editable = "." }\n\n[[package]]\nname = "idna"\nversion = "3.6"\nsource = { registry = "https://pypi.org/simple" }\n`,
        ),
      ),
    ).toEqual(["idna@3.6"]);
    expect(
      pairs(
        parseLockfile(
          "Gemfile.lock",
          `GEM\n  remote: https://rubygems.org/\n  specs:\n    nokogiri (1.10.0-x86_64-linux)\n      racc (~> 1.4)\n    rails (6.0.0)\n\nPLATFORMS\n  ruby\n`,
        ),
      ),
    ).toEqual(["nokogiri@1.10.0", "rails@6.0.0"]);
    expect(
      pairs(
        parseLockfile(
          "Cargo.lock",
          `[[package]]\nname = "app"\nversion = "0.1.0"\n\n[[package]]\nname = "smallvec"\nversion = "1.6.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n`,
        ),
      ),
    ).toEqual(["smallvec@1.6.0"]);
    expect(
      pairs(
        parseLockfile(
          "go.mod",
          `module example.com/app\n\ngo 1.21\n\nrequire github.com/gin-gonic/gin v1.7.0\n\nrequire (\n\tgolang.org/x/net v0.0.0-20210226172049-e18ecbb05110 // indirect\n\tgithub.com/x/y v2.0.0+incompatible\n)\n`,
        ),
      ),
    ).toEqual([
      "github.com/gin-gonic/gin@1.7.0",
      "github.com/x/y@2.0.0",
      "golang.org/x/net@0.0.0-20210226172049-e18ecbb05110",
    ]);
    expect(
      pairs(
        parseLockfile(
          "composer.lock",
          JSON.stringify({
            packages: [
              { name: "guzzlehttp/guzzle", version: "v7.0.0" },
              { name: "x/y", version: "dev-main" },
            ],
          }),
        ),
      ),
    ).toEqual(["guzzlehttp/guzzle@7.0.0"]);
    expect(
      pairs(
        parseLockfile(
          "packages.lock.json",
          JSON.stringify({
            dependencies: {
              "net6.0": {
                "Newtonsoft.Json": { type: "Direct", resolved: "12.0.1" },
                App: { type: "Project" },
              },
            },
          }),
        ),
      ),
    ).toEqual(["Newtonsoft.Json@12.0.1"]);
  });

  it("ignores broken files and dedupes across lockfiles", () => {
    expect(parseLockfile("package-lock.json", "{not json")).toEqual([]);
    const { list, files } = dedupeDependencies([
      { ecosystem: "npm", name: "a", version: "1.0.0", file: "package-lock.json", dev: true },
      { ecosystem: "npm", name: "a", version: "1.0.0", file: "web/package-lock.json" },
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]!.dev).toBe(false);
    expect([...files.values()][0]).toEqual(["package-lock.json", "web/package-lock.json"]);
  });
});

describe("advisory severity", () => {
  it("computes CVSS v3.1 base scores", () => {
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")).toBe(9.8);
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N")).toBe(6.1);
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N")).toBe(5.9);
    expect(cvss3BaseScore("CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H")).toBe(7.8);
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N")).toBe(0);
    expect(cvss3BaseScore("CVSS:4.0/AV:N/AC:L")).toBeNull();
  });

  it("prefers the database's own rating, then CVSS, and lists fixed versions", () => {
    const ghsa = advisoryFromOsv({
      id: "GHSA-p6mc-m468-83gw",
      aliases: ["CVE-2020-8203"],
      summary: "Prototype Pollution in lodash",
      severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H" }],
      database_specific: { severity: "HIGH" },
      affected: [
        {
          package: { name: "lodash", ecosystem: "npm" },
          ranges: [{ events: [{ introduced: "0" } as { fixed?: string }, { fixed: "4.17.19" }] }],
        },
      ],
    });
    expect(ghsa).toMatchObject({ severity: "high", score: 7.4, aliases: ["CVE-2020-8203"] });
    expect(ghsa.fixed.get("lodash")).toEqual(["4.17.19"]);
    expect(
      advisoryFromOsv({
        id: "PYSEC-1",
        severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
      }).severity,
    ).toBe("critical");
    expect(
      advisoryFromOsv({ id: "GHSA-x", database_specific: { severity: "MODERATE" } }).severity,
    ).toBe("medium");
    expect(advisoryFromOsv({ id: "RUSTSEC-1" }).severity).toBe("medium");
  });
});

describe("secret detection", () => {
  it("finds credentials by format and never returns more than a short preview", () => {
    const awsKey = ["AKIA", "Z7QWERTYUIOPASDF"].join("");
    const ghToken = ["ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
    const text = `const aws = "${awsKey}";\nconst docs = "AKIAIOSFODNN7EXAMPLE";\n\ntoken: ${ghToken}\n${["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" ")}\n`;
    const found = findSecrets(text);
    expect(found.map((f) => [f.type, f.line])).toEqual([
      ["private-key", 5],
      ["aws-access-key", 1],
      ["github-token", 4],
    ]);
    const aws = found.find((f) => f.type === "aws-access-key")!;
    expect(aws.preview).toBe("AKIA… (20 characters)");
  });

  it("flags Supabase service-role keys but not anon keys", () => {
    const jwt = (role: string) =>
      [
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
        Buffer.from(JSON.stringify({ iss: "supabase", ref: "abcdefghijklmnop", role })).toString(
          "base64url",
        ),
        "c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl",
      ].join(".");
    expect(findSecrets(`SUPABASE_KEY=${jwt("service_role")}`).map((f) => f.severity)).toEqual([
      "critical",
    ]);
    expect(findSecrets(`NEXT_PUBLIC_SUPABASE_ANON_KEY=${jwt("anon")}`)).toEqual([]);
  });

  it("skips local and placeholder database URLs", () => {
    expect(
      findSecrets(
        "DATABASE_URL=postgres://app:s3cr3tPassw0rd@db.internal.acme-corp.io:5432/app",
      ).map((f) => f.type),
    ).toEqual(["database-url"]);
    expect(findSecrets("DATABASE_URL=postgres://postgres:postgres@localhost:5432/app")).toEqual([]);
    expect(findSecrets("DATABASE_URL=postgres://user:${DB_PASSWORD}@prod.example.net/app")).toEqual(
      [],
    );
  });
});

describe("code and configuration rules", () => {
  it("matches risky patterns and skips sanitized or commented lines", () => {
    const js = [
      "const html = marked(input);",
      "el.innerHTML = html;",
      "el.innerHTML = DOMPurify.sanitize(html);",
      "// eval(userInput)",
      "eval(userInput);",
      "db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);",
      "const key = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;",
    ].join("\n");
    expect(findCodeIssues("src/app.ts", js).map((m) => [m.rule.id, m.line])).toEqual([
      ["dangerous-html", 2],
      ["eval", 5],
      ["sql-concat", 6],
      ["public-env-secret", 7],
    ]);
    expect(
      findCodeIssues(
        "app.py",
        'cur.execute(f"SELECT * FROM t WHERE id = {id}")\nyaml.load(data, Loader=yaml.SafeLoader)\nyaml.load(data)',
      ).map((m) => m.rule.id),
    ).toEqual(["py-sql-format", "py-unsafe-deserialization"]);
    expect(
      findCodeIssues("index.php", "<?php echo $_GET['q'];\necho htmlspecialchars($_GET['q']);").map(
        (m) => m.rule.id,
      ),
    ).toEqual(["php-echo-request"]);
  });

  it("checks Dockerfiles, compose files and committed env files", () => {
    expect(
      dockerfileIssues(
        "FROM node\nENV API_TOKEN=abc123\nRUN curl -fsSL https://x.sh | sh\nCMD node app.js",
      )
        .map((i) => i.id)
        .sort(),
    ).toEqual([
      "docker-curl-pipe-shell",
      "docker-runs-as-root",
      "docker-secret-in-image",
      "docker-unpinned-base",
    ]);
    expect(dockerfileIssues("FROM node:22-alpine\nUSER node\nCMD node app.js")).toEqual([]);
    expect(
      composeIssues(
        "services:\n  a:\n    privileged: true\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock",
      ).map((i) => i.id),
    ).toEqual(["compose-privileged", "compose-docker-socket"]);
    expect(isEnvFile(".env.production")).toBe(true);
    expect(isEnvFile("config/.env.example")).toBe(false);
    expect(envFileIssues("# empty\nAPI_KEY=\n")).toEqual([]);
    expect(envFileIssues("API_KEY=live-value\n")).toHaveLength(1);
  });

  it("checks GitHub Actions workflows", () => {
    const workflow = [
      "on: [pull_request_target, issues]",
      "permissions: write-all",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "        with:",
      "          ref: ${{ github.event.pull_request.head.sha }}",
      "      - uses: some-org/deploy-action@v2",
      "      - run: |",
      '          echo "Title: ${{ github.event.issue.title }}"',
      "      - name: safe",
      "        env:",
      "          TITLE: ${{ github.event.issue.title }}",
      '        run: echo "$TITLE"',
    ].join("\n");
    expect(workflowIssues(workflow).map((i) => [i.id, i.line])).toEqual([
      ["script-injection", 12],
      ["pull-request-target-checkout", 9],
      ["permissions-write-all", 2],
      ["unpinned-third-party-action", 10],
    ]);
  });

  it("fills URL templates without letting values add path segments", () => {
    expect(
      fillTemplate("https://github.com/{owner}/{repo}/archive/HEAD.tar.gz", {
        owner: "a-b",
        repo: "c.d",
      }),
    ).toBe("https://github.com/a-b/c.d/archive/HEAD.tar.gz");
    expect(fillTemplate("{owner}", { owner: "a?b#c" })).toBe("a%3Fb%23c");
  });
});
