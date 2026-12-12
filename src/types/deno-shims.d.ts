/** Minimal compiler shims to syntax-check Edge source without a live Deno runtime.
 * Runtime types are provided by Deno/Supabase when these functions are deployed.
 */
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};
declare module 'npm:@supabase/supabase-js@2' {
  export function createClient(...args: any[]): any;
}
