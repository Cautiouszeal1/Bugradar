import { describe, expect, it } from "vitest";

import { checkIpAddress, ipFamily, parseIPv4, parseIPv6 } from "../src/net/ip";

describe("parseIPv4", () => {
  it("parses dotted quads strictly", () => {
    expect(parseIPv4("8.8.8.8")).toBe(0x08080808);
    expect(parseIPv4("255.255.255.255")).toBe(0xffffffff);
    expect(parseIPv4("01.2.3.4")).toBeNull(); // leading zero (octal trick)
    expect(parseIPv4("1.2.3")).toBeNull();
    expect(parseIPv4("256.1.1.1")).toBeNull();
    expect(parseIPv4("1.2.3.4.5")).toBeNull();
  });
});

describe("parseIPv6", () => {
  it("handles compression, brackets and embedded IPv4", () => {
    expect(parseIPv6("::1")).toBe(1n);
    expect(parseIPv6("[::1]")).toBe(1n);
    expect(parseIPv6("::")).toBe(0n);
    expect(parseIPv6("2001:db8::1")).toBe(0x20010db8000000000000000000000001n);
    expect(parseIPv6("::ffff:127.0.0.1")).toBe(0xffff7f000001n);
    expect(parseIPv6("1:2:3:4:5:6:7:8")).not.toBeNull();
  });

  it("rejects malformed input and zone IDs", () => {
    expect(parseIPv6("1:2:3")).toBeNull();
    expect(parseIPv6("1::2::3")).toBeNull();
    expect(parseIPv6("fe80::1%eth0")).toBeNull();
    expect(parseIPv6("12345::")).toBeNull();
    expect(parseIPv6("example.com")).toBeNull();
  });
});

describe("checkIpAddress", () => {
  const blocked: Array<[string, string]> = [
    ["127.0.0.1", "loopback"],
    ["127.255.0.9", "loopback"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.10", "private"],
    ["169.254.169.254", "link_local"],
    ["100.64.0.1", "shared_address"],
    ["100.100.100.200", "shared_address"],
    ["0.0.0.0", "unspecified"],
    ["224.0.0.1", "multicast"],
    ["255.255.255.255", "reserved"],
    ["192.0.2.1", "documentation"],
    ["198.18.5.5", "benchmarking"],
    ["::1", "loopback"],
    ["::", "unspecified"],
    ["fc00::1", "unique_local"],
    ["fd00:ec2::254", "unique_local"],
    ["fe80::1", "link_local"],
    ["ff02::1", "multicast"],
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:169.254.169.254", "link_local"],
    ["::ffff:7f00:1", "loopback"],
    ["64:ff9b::7f00:1", "translation"],
    ["2002:7f00:1::", "translation"],
    ["2001::1", "reserved"],
    ["2001:db8::1", "documentation"],
    ["::127.0.0.1", "not_global_unicast"],
  ];
  for (const [address, reason] of blocked) {
    it(`blocks ${address} (${reason})`, () => {
      const result = checkIpAddress(address);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe(reason);
    });
  }

  for (const address of [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.215.14",
    "172.32.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ]) {
    it(`allows public address ${address}`, () => {
      expect(checkIpAddress(address).ok).toBe(true);
    });
  }

  it("treats garbage as invalid", () => {
    expect(checkIpAddress("not-an-ip")).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("detects literal families", () => {
    expect(ipFamily("1.2.3.4")).toBe(4);
    expect(ipFamily("[2606:4700::1]")).toBe(6);
    expect(ipFamily("example.com")).toBe(0);
  });
});
