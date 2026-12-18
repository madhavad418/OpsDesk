/** Which LLM service the app's AI features call. NVIDIA NIM when
 *  NVIDIA_API_KEY is set (OpenAI-compatible API at integrate.api.nvidia.com),
 *  otherwise OpenRouter as before. Both speak the same chat-completions
 *  format; only the URL, key, model names and a few OpenRouter-only request
 *  fields differ.
 *
 *  Env:
 *    NVIDIA_API_KEY         nvapi-… key; switches every AI feature to NIM
 *    NVIDIA_MODEL           text model (default nvidia/nemotron-3.5-lightning-30b-a3b)
 *    NVIDIA_VISION_MODELS   comma-separated vision models for document reading
 *    OPENROUTER_API_KEY     used only when NVIDIA_API_KEY is not set */

export interface AiProvider {
  name: "NVIDIA NIM" | "OpenRouter";
  url: string;
  apiKey: string;
  /** Model for the analyst, shift planner and roster change requests. */
  chatModel: string;
  /** Vision models for reading compliance documents, in preference order (null = keep the OCR module's own list). */
  visionModels: string[] | null;
  /** OpenRouter accepts `reasoning` and `plugins`; NIM does not. */
  openRouterExtras: boolean;
  /** Extra request fields for this provider. */
  extraBody: Record<string, unknown>;
  headers: Record<string, string>;
}

const list = (v: string | undefined) => v?.split(",").map((s) => s.trim()).filter(Boolean);

export function aiProvider(): AiProvider | null {
  const nim = process.env.NVIDIA_API_KEY?.trim();
  if (nim) {
    return {
      name: "NVIDIA NIM",
      url: "https://integrate.api.nvidia.com/v1/chat/completions",
      apiKey: nim,
      // Probed 8 Dec 2026: read a roster change request into correct JSON in
      // ~1.5s with thinking off. Nemotron Ultra was right too but much slower.
      chatModel: process.env.NVIDIA_MODEL?.trim() || "nvidia/nemotron-3.5-lightning-30b-a3b",
      visionModels: list(process.env.NVIDIA_VISION_MODELS) ?? [
        "nvidia/nemotron-3.5-super-vl-120b-a12b",
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      ],
      openRouterExtras: false,
      // Nemotron thinks before answering by default (~1,200 hidden tokens on a
      // roster request), which can use up max_tokens and leave no answer. The
      // prompts already spell out the JSON wanted, so thinking stays off.
      extraBody: { chat_template_kwargs: { enable_thinking: false } },
      headers: {},
    };
  }
  const or = process.env.OPENROUTER_API_KEY?.trim();
  if (or) {
    return {
      name: "OpenRouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: or,
      chatModel: "qwen/qwen3.7-flash",
      visionModels: null,
      openRouterExtras: true,
      extraBody: {},
      headers: { "HTTP-Referer": "https://jsan-opsdesk.vercel.app" },
    };
  }
  return null;
}

/** The text model in use, for labelling answers. */
export const chatModelName = () => aiProvider()?.chatModel ?? "not configured";
