import { describe, expect, it } from "vitest";
import { escapeDrawtext, escapeFilterPath } from "../src";

describe("escapeDrawtext", () => {
  it("leaves plain text alone", () => expect(escapeDrawtext("HELLO WORLD")).toBe("HELLO WORLD"));
  it("escapes colon, quote, percent, backslash across all layers", () => {
    expect(escapeDrawtext("a:b")).toBe("a\\\\:b");
    expect(escapeDrawtext("it's")).toBe("it\\\\\\'s");
    expect(escapeDrawtext("50%")).toBe("50\\\\\\\\%");
    expect(escapeDrawtext("a\\b")).toBe("a\\\\\\\\\\\\\\\\b");
  });
  it("escapes filtergraph separators", () => {
    expect(escapeDrawtext("a,b;c[d]")).toBe(String.raw`a\,b\;c\[d\]`);
  });
  it("flattens newlines", () => expect(escapeDrawtext("a\nb")).toBe("a b"));
});

describe("escapeFilterPath", () => {
  it("uses forward slashes and escapes the drive colon", () => {
    expect(escapeFilterPath("C:\\Windows\\Fonts\\a.ttf")).toBe("C\\\\:/Windows/Fonts/a.ttf");
  });
  it("strips the Windows verbatim prefix", () => {
    expect(escapeFilterPath("\\\\?\\C:\\a\\font.ttf")).toBe(escapeFilterPath("C:\\a\\font.ttf"));
  });
});
