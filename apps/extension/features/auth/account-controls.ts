import { browser } from "wxt/browser";
import type { AuthRequest, AuthState } from "./auth-state";

function requiredElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing popup element: ${id}`);
  return element;
}

const heading = document.getElementById("heading");
const description = document.getElementById("description");
const feedback = requiredElement("feedback");
const signIn = requiredElement("sign-in");
const signOut = requiredElement("sign-out");
const openWorkspace = requiredElement("open-workspace");
let statusTimer: number | undefined;

function setBusy(button: HTMLElement, busy: boolean) {
  button.toggleAttribute("disabled", busy);
  button.setAttribute("aria-busy", String(busy));
}

function render(state: AuthState, request: AuthRequest) {
  if (state.kind === "error" && request === "auth:sign-out") {
    setBusy(signOut, false);
    feedback.textContent = "Couldn’t sign out. Try again.";
    return;
  }

  const account = state.kind === "signed-in" ? state.account : null;
  if (heading)
    heading.textContent = account
      ? "You’re signed in."
      : "Save your details once.";
  if (description)
    description.textContent = account
      ? (account.email ?? "Your Google account is connected.")
      : "Sign in to set up a profile you can reuse on web forms.";
  signIn.hidden = Boolean(account);
  signOut.hidden = !account;
  openWorkspace.hidden = !account;
  setBusy(signIn, state.kind === "signing-in");
  signIn.toggleAttribute(
    "disabled",
    state.kind === "signing-in" || state.kind === "unconfigured",
  );
  setBusy(signOut, false);

  switch (state.kind) {
    case "signing-in":
      feedback.textContent = "Finish signing in with Google.";
      statusTimer = window.setTimeout(() => void send("auth:status"), 800);
      break;
    case "cancelled":
      feedback.textContent = "Sign-in was cancelled. Try again any time.";
      break;
    case "error":
      feedback.textContent = "Couldn’t connect to your account. Try again.";
      break;
    case "unconfigured":
      feedback.textContent = "Google sign-in isn’t set up in this build.";
      break;
    default:
      feedback.textContent = "";
  }
}

async function send(request: AuthRequest) {
  window.clearTimeout(statusTimer);
  try {
    const state: AuthState | undefined =
      await browser.runtime.sendMessage(request);
    render(state ?? { kind: "error" }, request);
  } catch {
    render({ kind: "error" }, request);
  }
}

signIn.addEventListener("click", () => {
  setBusy(signIn, true);
  feedback.textContent = "Opening Google…";
  void send("auth:sign-in");
});
signOut.addEventListener("click", () => {
  setBusy(signOut, true);
  feedback.textContent = "Signing out…";
  void send("auth:sign-out");
});
void send("auth:status");

openWorkspace.addEventListener("click", () => {
  void browser.tabs.create({ url: browser.runtime.getURL("/workspace.html") });
});
