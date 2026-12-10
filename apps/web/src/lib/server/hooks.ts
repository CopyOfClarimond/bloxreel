// Single integration point for jobs and the AI brain. Routes call only these two functions.

export async function enqueue(jobName: string, payload: Record<string, unknown>): Promise<void> {
  // shortcut: wired to Trigger.dev tasks.trigger in the integration step
  console.info("[enqueue]", jobName, Object.keys(payload).join(","));
}

export type BrainStep = "plan" | "score" | "captions" | "director";

export async function runBrain(step: BrainStep, input: unknown, userId: string): Promise<unknown> {
  // shortcut: wired to @bloxreel/brain in the integration step; demo data until then
  void input;
  void userId;
  const demo: Record<BrainStep, unknown> = {
    plan: { hook: "Wait for the end", moments: [], captions: true },
    score: { scores: [] },
    captions: { title: "Demo title", caption: "Demo caption", hashtags: ["roblox", "gaming"] },
    director: { commands: [] },
  };
  return demo[step];
}
