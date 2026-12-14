import { describe, expect, it } from "vitest";
import { redact, redacted } from "../src/shared/analytics.ts";

// What leaves for PostHog must never carry something that opens a board or lets someone in
describe("analytics", () => {
  it("strips every board secret, key, token and code from what is sent, and keeps the rest", () => {
    const sent = [
      "https://whiteboard.construct.computer/b/9fK2xQ7mAb#R4tPq8Lm2Zs5Vw9Xy3Bc6Df1Gh7Jk",
      "https://whiteboard.construct.computer/b/9fK2xQ7mAb/t/tsk_8f3k2#R4tPq8Lm2Zs5Vw9Xy3Bc6Df1Gh7Jk",
      "/claim/9fK2xQ7mAb#c0de5ecret",
      "wb_live_9fK2xQ7mAb_8kPc15Ea52NEmmJPNTxEAtBJ6HwTfTyx",
      "wbp_9fK2xQ7mAb_R4tPq8Lm2Zs5Vw9Xy3Bc6Df1Gh7Jk",
      "whsec_c2VjcmV0LXNoYXJlZA==",
      "curl -fsS https://whiteboard.construct.computer/api/v1/join -d code=9fK2xQ7mAb-JQ4M7PX2",
      '{"key":"anything","secret":"anything","code":"anything"}',
      "Authorization: Bearer abc.def.ghi",
      "https://construct.computer/?prompt=run%20-d%20code%3D9fK2xQ7mAb-JQ4M7PX2%20and%20open%20%2Fb%2F9fK2xQ7mAb%23R4tPq8Lm2Zs5"
    ].map(redact);
    for (const secret of ["R4tPq8Lm2Zs5", "c0de5ecret", "8kPc15Ea52NEmm", "c2VjcmV0LXNoYXJlZA", "JQ4M7PX2", "anything", "abc.def.ghi"]) {
      expect(sent.join("\n")).not.toContain(secret);
    }
    expect(redact("https://whiteboard.construct.computer/b/9fK2xQ7mAb#R4tPq8Lm2Zs5")).toBe("https://whiteboard.construct.computer/b/9fK2xQ7mAb#[secret]");
    expect(redact("Weeblet moved Write the FAQ section to Done")).toBe("Weeblet moved Write the FAQ section to Done");
  });

  it("clears every secret in a whole event, even one beside a quote or inside copied JSON", () => {
    const event = redacted({
      message: 'open "https://whiteboard.construct.computer/b/9fK2xQ7mAb#R4tPq8Lm2Zs5Vw9Xy3Bc6Df1Gh7Jk"',
      nested: { list: ["wbp_9fK2xQ7mAb_8kPc15Ea52NEmmJPNTxEAtBJ6HwTfTyx"], copied: '{"secret":"c0de5ecret"}' },
      secret: "anything"
    });
    const sent = JSON.stringify(event);
    for (const secret of ["R4tPq8Lm2Zs5", "8kPc15Ea52NEmm", "c0de5ecret", "anything"]) expect(sent).not.toContain(secret);
    expect(event.message).toBe('open "https://whiteboard.construct.computer/b/9fK2xQ7mAb#[secret]"');
  });
});
