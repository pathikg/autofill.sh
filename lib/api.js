// OpenRouter API client — shared types and constants
// Actual API calls are made from the background service worker
// to avoid CORS issues in content scripts

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export const DEFAULT_MODELS = {
  parse: "google/gemini-3.1-flash-lite-preview",
  fill: "google/gemini-3-flash-preview",
};
