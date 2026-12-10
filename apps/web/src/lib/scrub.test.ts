import { describe, expect, it } from "vitest";
import { scrubEvent } from "./scrub";

describe("scrubEvent", () => {
  it("drops cookies/headers and redacts secrets", () => {
    const out = scrubEvent({
      request: { cookies: { a: "1" }, headers: { b: "2" } },
      message: 'mail me@x.com code 123456 Bearer abc.def https://r2/x?X-Amz-Signature=zz&a=1 "quoted"',
    });
    expect(out.request).toEqual({});
    expect(out).toMatchObject({ message: expect.not.stringMatching(/me@x\.com|123456|abc\.def|Amz/) });
    expect(JSON.stringify(out)).toContain("quoted");
  });
});
