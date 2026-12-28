import type { CheckoutCfg } from "./mock";

type PaddleJs = {
  Environment: { set(env: "sandbox"): void };
  Initialize(o: { token: string; eventCallback?: (e: { name?: string }) => void }): void;
  Checkout: { open(o: unknown): void };
};

let script: Promise<PaddleJs> | null = null;
let ready = false;
let onDone: (() => void) | undefined;

function load(): Promise<PaddleJs> {
  const w = window as unknown as { Paddle?: PaddleJs };
  if (w.Paddle) return Promise.resolve(w.Paddle);
  script ??= new Promise<PaddleJs>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    s.async = true;
    s.onload = () => (w.Paddle ? resolve(w.Paddle) : reject(new Error("Paddle missing")));
    s.onerror = () => {
      script = null; // let the next click retry
      reject(new Error("Paddle failed to load"));
    };
    document.head.append(s);
  });
  return script;
}

/** The plan arrives by webhook a few seconds after payment, so look again a few times. The dashboard provider outlives the page that calls this. */
export const refreshAfterPayment = (refresh: () => void) => [2_000, 6_000, 15_000, 40_000].forEach((ms) => setTimeout(refresh, ms));

/** Loads and starts Paddle.js once. `done` runs after a completed payment. */
export async function initPaddle(cfg: CheckoutCfg, done?: () => void): Promise<PaddleJs> {
  const paddle = await load();
  onDone = done;
  if (!ready) {
    if (cfg.env === "sandbox") paddle.Environment.set("sandbox");
    paddle.Initialize({ token: cfg.token, eventCallback: (e) => e.name === "checkout.completed" && onDone?.() });
    ready = true;
  }
  return paddle;
}

/** Opens the Paddle overlay. Resolves once it is open; `done` runs after a completed payment. */
export async function openCheckout(cfg: CheckoutCfg, priceId: string, done?: () => void) {
  const paddle = await initPaddle(cfg, done);
  paddle.Checkout.open({
    items: [{ priceId, quantity: 1 }],
    customer: { email: cfg.email },
    customData: { user_id: cfg.userId }, // the webhook reads this to find the account
    settings: { displayMode: "overlay", variant: "one-page" },
  });
}
