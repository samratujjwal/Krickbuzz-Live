import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";

const configUrl = new URL("../server/src/config.js", import.meta.url).href;

const loadScript = `
try {
  const first = await import(process.env.CONFIG_URL);
  const second = await import(process.env.CONFIG_URL);
  console.log("RESULT:" + JSON.stringify({
    ok: true,
    redisUrl: first.config.redisUrl,
    matchCount: first.config.matchCount,
    tournamentEnabled: first.config.tournamentEnabled,
    instanceId: first.config.instanceId,
    instanceIdStable: first.config.instanceId === second.config.instanceId
  }));
} catch (error) {
  console.log("RESULT:" + JSON.stringify({ ok: false, error: error.message }));
}
`;

function loadConfig(overrides = {}) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", loadScript], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: { PATH: process.env.PATH, CONFIG_URL: configUrl, ...overrides }
  });
  const line = result.stdout.split("\n").find((entry) => entry.startsWith("RESULT:"));
  if (!line) {
    throw new Error(`config subprocess produced no result, status ${result.status}, stderr: ${result.stderr}`);
  }
  return JSON.parse(line.slice("RESULT:".length));
}

describe("config defaults", () => {
  it("uses zero-config defaults when no new env is set", () => {
    const loaded = loadConfig();
    expect(loaded.ok).toBe(true);
    expect(loaded.redisUrl).toBe("");
    expect(loaded.matchCount).toBe(1);
    expect(loaded.tournamentEnabled).toBe(false);
  });

  it("treats empty strings as unset", () => {
    const loaded = loadConfig({ REDIS_URL: "", MATCH_COUNT: "", TOURNAMENT_ENABLED: "" });
    expect(loaded.ok).toBe(true);
    expect(loaded.redisUrl).toBe("");
    expect(loaded.matchCount).toBe(1);
    expect(loaded.tournamentEnabled).toBe(false);
  });

  it("gives a hostname plus 12 hex instance id, stable within a process", () => {
    const loaded = loadConfig();
    expect(loaded.ok).toBe(true);
    expect(loaded.instanceId).toMatch(/^.+-[0-9a-f]{12}$/);
    expect(loaded.instanceIdStable).toBe(true);
  });

  it("gives a different instance id to a different process", () => {
    const first = loadConfig();
    const second = loadConfig();
    expect(first.instanceId).not.toBe(second.instanceId);
  });
});

describe("config MATCH_COUNT", () => {
  it("parses MATCH_COUNT=3", () => {
    const loaded = loadConfig({ MATCH_COUNT: "3" });
    expect(loaded.ok).toBe(true);
    expect(loaded.matchCount).toBe(3);
  });

  it("accepts the boundary values 1 and 10", () => {
    expect(loadConfig({ MATCH_COUNT: "1" }).matchCount).toBe(1);
    expect(loadConfig({ MATCH_COUNT: "10" }).matchCount).toBe(10);
  });

  it.each(["0", "11", "abc", "2.5"])("throws at load for MATCH_COUNT=%s", (value) => {
    const loaded = loadConfig({ MATCH_COUNT: value });
    expect(loaded.ok).toBe(false);
    expect(loaded.error).toContain("MATCH_COUNT");
  });

  it("fails the process loudly on an invalid MATCH_COUNT", () => {
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", "await import(process.env.CONFIG_URL);"],
      {
        cwd: tmpdir(),
        encoding: "utf8",
        env: { PATH: process.env.PATH, CONFIG_URL: configUrl, MATCH_COUNT: "99" }
      }
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("MATCH_COUNT");
  });
});

describe("config TOURNAMENT_ENABLED", () => {
  it.each([
    ["true", true],
    ["1", true],
    ["false", false],
    ["0", false]
  ])("parses TOURNAMENT_ENABLED=%s as %s", (value, expected) => {
    const loaded = loadConfig({ TOURNAMENT_ENABLED: value });
    expect(loaded.ok).toBe(true);
    expect(loaded.tournamentEnabled).toBe(expected);
  });

  it("throws at load for TOURNAMENT_ENABLED=yes", () => {
    const loaded = loadConfig({ TOURNAMENT_ENABLED: "yes" });
    expect(loaded.ok).toBe(false);
    expect(loaded.error).toContain("TOURNAMENT_ENABLED");
  });
});

describe("config REDIS_URL", () => {
  it("accepts a redis:// URL", () => {
    const loaded = loadConfig({ REDIS_URL: "redis://localhost:6379" });
    expect(loaded.ok).toBe(true);
    expect(loaded.redisUrl).toBe("redis://localhost:6379");
  });

  it("accepts a rediss:// URL with credentials", () => {
    const url = "rediss://user:pass@cache.example.com:6380";
    const loaded = loadConfig({ REDIS_URL: url });
    expect(loaded.ok).toBe(true);
    expect(loaded.redisUrl).toBe(url);
  });

  it("throws for an http:// URL without echoing the value", () => {
    const loaded = loadConfig({ REDIS_URL: "http://secret-host-xyz:1234/some-password" });
    expect(loaded.ok).toBe(false);
    expect(loaded.error).toContain("REDIS_URL");
    expect(loaded.error).not.toContain("secret-host-xyz");
    expect(loaded.error).not.toContain("some-password");
  });

  it.each(["redis://", "not-a-url"])("throws for REDIS_URL=%s", (value) => {
    const loaded = loadConfig({ REDIS_URL: value });
    expect(loaded.ok).toBe(false);
    expect(loaded.error).toContain("REDIS_URL");
  });
});
