export function resolveStaticUrl(apiUrl: string, path: string): string {
  if (!path) return "";
  if (/^(https?:|wss?:|data:|blob:)/i.test(path)) return path;

  // Older clients stored the production proxy prefix in attachment messages.
  const relative = path.startsWith("/") ? path : `/${path}`;
  if (apiUrl && relative.startsWith(`${apiUrl}/static/`)) return relative;
  return apiUrl + relative.replace(/^\/api(?=\/static\/)/, "");
}
