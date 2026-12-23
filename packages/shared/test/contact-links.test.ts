import { describe, expect, it } from "vitest";

import {
  decodeEntities,
  emailBelongsToSite,
  extractContactPageLinks,
  extractRoleEmails,
  htmlText,
} from "../src";

const HOME = `
<!doctype html><html><body>
  <nav>
    <a href="/about">About</a>
    <a href="/contact">Contact</a>
    <a href="https://www.example.com/help/">Help</a>
    <a href="/legal/responsible-disclosure.html">Report a vulnerability</a>
    <a href="/blog/contact-sports">Our blog</a>
    <a href="https://evil.example.net/contact">Contact (other site)</a>
    <a href="/logout">Contact us</a>
    <a href="mailto:jane.doe@example.com">Jane</a>
    <!-- <a href="/support">Support</a> -->
    <a href="/en/get-in-touch#form">Get in touch</a>
    <a href="/contacts-api">API</a>
    <a href='/support' class="x">Customer support</a>
  </nav>
</body></html>`;

describe("extractContactPageLinks", () => {
  const links = extractContactPageLinks(HOME, "https://example.com/", "example.com");

  it("finds contact, support and disclosure pages on the same site", () => {
    expect(links).toEqual([
      { type: "contact_page", url: "https://example.com/contact", text: "Contact" },
      { type: "support_page", url: "https://www.example.com/help/", text: "Help" },
      {
        type: "security_policy",
        url: "https://example.com/legal/responsible-disclosure.html",
        text: "Report a vulnerability",
      },
      { type: "contact_page", url: "https://example.com/en/get-in-touch", text: "Get in touch" },
      { type: "support_page", url: "https://example.com/support", text: "Customer support" },
    ]);
  });

  it("ignores other hosts, state-changing links, comments and look-alike paths", () => {
    const urls = links.map((l) => l.url);
    expect(urls.some((u) => u.includes("evil.example.net"))).toBe(false);
    expect(urls.some((u) => u.includes("logout"))).toBe(false);
    expect(urls.some((u) => u.includes("contact-sports") || u.includes("contacts-api"))).toBe(
      false,
    );
  });

  it("caps results per type", () => {
    const many = Array.from({ length: 6 }, (_, i) => `<a href="/contact-${i}">Contact</a>`).join(
      "",
    );
    expect(extractContactPageLinks(many, "https://example.com/", "example.com")).toHaveLength(2);
  });
});

describe("extractRoleEmails", () => {
  it("keeps role addresses on the site's domain and skips personal or foreign ones", () => {
    const html = `
      <a href="mailto:support@example.com?subject=Hi">Email support</a>
      <a href="MAILTO:Security@Example.com">Security</a>
      <a href="mailto:jane.doe@example.com">Jane Doe</a>
      <a href="mailto:help@other-company.example">Partner</a>
      <a href="mailto:info@help.example.com,hello@example.com">Info</a>
      <a href="mailto:support%40example.com">Encoded</a>`;
    expect(extractRoleEmails(html, "www.example.com")).toEqual([
      { email: "support@example.com", forSecurity: false },
      { email: "security@example.com", forSecurity: true },
      { email: "info@help.example.com", forSecurity: false },
      { email: "hello@example.com", forSecurity: false },
    ]);
  });

  it("does not attribute a hosting platform's address to a site hosted on it", () => {
    expect(emailBelongsToSite("github.io", "someone.github.io")).toBe(false);
    expect(emailBelongsToSite("example.com", "shop.example.com")).toBe(true);
    expect(emailBelongsToSite("example.com.evil.net", "example.com")).toBe(false);
  });
});

describe("html helpers", () => {
  it("decodes entities and collapses text", () => {
    expect(decodeEntities("Tom &amp; Jerry &#39;24 &#x41;")).toBe("Tom & Jerry '24 A");
    expect(htmlText("<span>Contact</span>\n  <b>us</b>")).toBe("Contact us");
    expect(decodeEntities("&#0; &#xFFFFFFF;")).toBe("&#0; &#xFFFFFFF;");
  });
});
