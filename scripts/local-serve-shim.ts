/** Local stand-in for Deno's std serve(), so each function can listen on its own port. */
export function serve(handler: (request: Request) => Response | Promise<Response>): void {
  const port = Number(Deno.env.get("FUNCTION_PORT") ?? "8000");
  Deno.serve({ port, hostname: "127.0.0.1" }, (request) => handler(request));
}
