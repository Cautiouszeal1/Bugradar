import { describe, expect, it } from "vitest";

import {
  fileContainsRepositoryToken,
  fillUrlTemplate,
  parseRepositoryInput,
  repositoryVerificationLine,
} from "../src/utils/repository";

describe("repository input", () => {
  it("accepts the common ways people paste a repository", () => {
    for (const input of [
      "acme/shop",
      " acme/shop.git ",
      "https://github.com/acme/shop",
      "https://www.github.com/acme/shop/tree/main/src",
      "github.com/acme/shop?tab=readme",
      "git@github.com:acme/shop.git",
    ])
      expect(parseRepositoryInput(input)).toEqual({ owner: "acme", name: "shop" });
  });

  it("refuses other hosts and invalid names", () => {
    for (const input of [
      "https://gitlab.com/acme/shop",
      "acme",
      "acme/..",
      "-bad/shop",
      "acme/sh op",
      "user@acme/shop",
      "ftp://github.com/a/b",
    ])
      expect(parseRepositoryInput(input)).toBeNull();
  });
});

describe("repository verification file", () => {
  const token = "a".repeat(64);
  it("matches only a whole line with the exact token", () => {
    expect(
      fileContainsRepositoryToken(`# BugRadar\n${repositoryVerificationLine(token)}\n`, token),
    ).toBe(true);
    expect(fileContainsRepositoryToken(`${repositoryVerificationLine(token)}extra`, token)).toBe(
      false,
    );
    expect(fileContainsRepositoryToken(repositoryVerificationLine("b".repeat(64)), token)).toBe(
      false,
    );
    expect(fileContainsRepositoryToken(repositoryVerificationLine("short"), "short")).toBe(false);
  });

  it("encodes template values", () => {
    expect(fillUrlTemplate("https://x/{owner}/{repo}", { owner: "a", repo: "b/../c" })).toBe(
      "https://x/a/b%2F..%2Fc",
    );
  });
});
