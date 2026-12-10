export const EVENTS = {
  signup_completed: "signup_completed",
  app_linked: "app_linked",
  game_connected: "game_connected",
  onboarding_completed: "onboarding_completed",
  generation_started: "generation_started",
  generation_completed: "generation_completed",
  generation_failed: "generation_failed",
  paywall_viewed: "paywall_viewed",
  subscription_started: "subscription_started",
  subscription_cancelled: "subscription_cancelled",
  post_published: "post_published",
} as const;
export type EventName = keyof typeof EVENTS;
