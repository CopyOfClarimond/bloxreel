import type { Deps } from "../deps";
import { dayKey } from "./common";

export async function spendWatch(d: Deps): Promise<{ spendUsd: number; level: 0 | 1 | 2; killSwitchSet: boolean }> {
  const alert = d.config.dailySpendAlertUsd;
  const now = d.now();
  const today = Date.parse(`${dayKey(now)}T00:00:00Z`);
  await d.db.clearSpendStop(today); // yesterday's stop ends by itself
  const spendUsd = await d.db.getAiSpendSince(today);
  const level = !(alert > 0) ? 0 : spendUsd >= 2 * alert ? 2 : spendUsd >= alert ? 1 : 0;
  let killSwitchSet = false;
  if (level === 0) return { spendUsd, level, killSwitchSet };

  if (level === 2 && (await d.db.getKillSwitch()) === "none") {
    await d.db.setKillSwitch("batches", `daily AI spend ${spendUsd} >= 2x alert ${alert}`);
    killSwitchSet = true;
  }
  if (await d.db.claimOnce(`spend_alert:${dayKey(now)}:${level}`)) {
    for (const to of d.config.opsEmails) {
      await d.sendEmail("spend_alert", to, { spendUsd, alertUsd: alert, level, killSwitchSet });
    }
  }
  return { spendUsd, level, killSwitchSet };
}
