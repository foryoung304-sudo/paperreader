// Stateless Cloudflare Pages Function: POST /api/llm
// Forwards OpenAI-compatible requests to bypass browser CORS without persisting keys.

function isAllowedUpstream(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export async function onRequestPost(context) {
  const jsonHeaders = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  };
  try {
    const { baseUrl, apiKey, model, messages, temperature, jsonMode } = await context.request.json();
    if (!baseUrl || !model || !Array.isArray(messages)) {
      return new Response(JSON.stringify({ error: "缺少必要参数 (baseUrl / model / messages)" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }
    if (!isAllowedUpstream(baseUrl)) {
      return new Response(JSON.stringify({ error: "仅支持公网 HTTPS 接口地址" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    const endpoint = `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;
    const headers = { "Content-Type": "application/json" };
    if (apiKey && String(apiKey).trim()) {
      headers.Authorization = `Bearer ${String(apiKey).trim()}`;
    }

    const body = {
      model,
      messages,
      temperature: typeof temperature === "number" ? temperature : 0.3,
    };
    if (jsonMode) body.response_format = { type: "json_object" };

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      return new Response(
        JSON.stringify({ error: `上游接口返回 HTTP ${upstream.status}: ${text.slice(0, 200)}` }),
        { status: upstream.status, headers: jsonHeaders },
      );
    }

    const data = await upstream.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return new Response(JSON.stringify({ error: "模型返回空内容" }), { status: 502, headers: jsonHeaders });
    }
    return new Response(JSON.stringify({ content }), { status: 200, headers: jsonHeaders });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "代理转发失败" }),
      { status: 502, headers: jsonHeaders },
    );
  }
}
