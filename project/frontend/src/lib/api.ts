const API_BASE = "http://localhost:10002";
const WS_BASE = "ws://localhost:10002";

export async function fetchApi(path: string, options?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  return res.json();
}

export async function postApi(path: string, body: unknown) {
  return fetchApi(path, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getWsUrl() {
  return `${WS_BASE}/ws`;
}

export { API_BASE };
