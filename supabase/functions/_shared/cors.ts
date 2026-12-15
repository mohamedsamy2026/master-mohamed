export const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const defaultOrigins = [
  'https://master-mohamed.vercel.app',
  'http://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost:4173', 'http://127.0.0.1:4173',
];

export function browserHandler(handler: (request: Request) => Response | Promise<Response>) {
  return async (request: Request) => {
    const origin = request.headers.get('origin');
    const configured: string[] = String(Deno.env.get('BROWSER_ALLOWED_ORIGINS') ?? '').split(',').map(value => value.trim());
    const allowed = new Set([...defaultOrigins, ...configured.filter(value => {
      try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value; }
      catch { return false; }
    })]);
    if (origin && !allowed.has(origin)) return corsResponse({ error: 'Origin not allowed' }, 403);
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.set('Vary', 'Origin');
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    return new Response(response.body, { status: response.status, headers });
  };
}

export function corsResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function preflight(req: Request): Response | null {
  return req.method === 'OPTIONS'
    ? new Response(null, { status: 204, headers: corsHeaders })
    : null;
}
