// Stateless Vercel Serverless Function: forwards OpenAI-compatible chat requests
// to solve browser CORS on public HTTPS deployments. Never stores API keys.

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

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const { baseUrl, apiKey, model, messages, temperature, jsonMode } = req.body || {};
    if (!baseUrl || !model || !Array.isArray(messages)) {
      res.status(400).json({ error: "缺少必要参数 (baseUrl / model / messages)" });
      return;
    }
    if (!isAllowedUpstream(baseUrl)) {
      res.status(400).json({ error: "仅支持公网 HTTPS 接口地址" });
      return;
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
      res.status(upstream.status).json({ error: `上游接口返回 HTTP ${upstream.status}: ${text.slice(0, 200)}` });
      return;
    }

    const data = await upstream.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      res.status(502).json({ error: "模型返回空内容" });
      return;
    }
    res.status(200).json({ content });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "代理转发失败" });
  }
}
