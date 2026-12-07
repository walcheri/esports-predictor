import { requestGeminiCompletion, textFromGemini } from './gemini.ts';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test('uses preferred Gemini model and keeps the key out of the URL', async () => {
  let calls = 0;
  const mock: typeof fetch = async (url, init) => {
    calls++;
    const address = String(url);
    assert(address.endsWith('/models/gemini-3.1-flash-lite:generateContent'), 'preferred model changed');
    assert(!address.includes('synthetic-gemini-key') && !new URL(address).searchParams.has('key'), 'key leaked into URL');
    const headers = new Headers(init?.headers);
    assert(headers.get('x-goog-api-key') === 'synthetic-gemini-key', 'key header missing');
    const body = JSON.parse(String(init?.body));
    assert(body.systemInstruction.parts[0].text === 'system', 'system prompt was dropped');
    assert(body.contents[0].parts[0].text === 'match', 'user prompt was dropped');
    assert(!('model' in body), 'Groq model field must not be sent to Gemini');
    return Response.json({ candidates: [{ content: { parts: [{ text: 'report' }] } }] });
  };
  const result = await requestGeminiCompletion('synthetic-gemini-key', {
    messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'match' }],
  }, mock);
  assert(result.ok && calls === 1, 'should not retry success');
  assert(textFromGemini(await result.json()) === 'report', 'report text missing');
});

Deno.test('recovers a missing model from the Gemini catalog', async () => {
  const calls: string[] = [];
  const mock: typeof fetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return Response.json({ error: { status: 'NOT_FOUND', code: 404 } }, { status: 404 });
    if (String(url).includes('/models?')) {
      return Response.json({ models: [
        { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-4-neon', supportedGenerationMethods: ['generateContent'] },
      ] });
    }
    return Response.json({ candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 'report' }] } }] });
  };
  const result = await requestGeminiCompletion('synthetic-gemini-key', { messages: [] }, mock);
  assert(result.ok && calls.length === 3, 'must discover and retry once');
  assert(calls[2].endsWith('/models/gemini-4-neon:generateContent'), 'must use the catalog model');
  assert(textFromGemini(await result.json()) === 'report', 'thought text leaked into the report');
});

Deno.test('does not retry auth or unrelated 404 errors', async () => {
  for (const [status, error] of [[401, 'UNAUTHENTICATED'], [404, 'PERMISSION_DENIED']] as const) {
    let calls = 0;
    const mock: typeof fetch = async () => {
      calls++;
      return Response.json({ error: { status: error } }, { status });
    };
    const result = await requestGeminiCompletion('synthetic-gemini-key', {}, mock);
    assert(result.status === status && calls === 1, `unexpected retry for ${status}`);
  }
});

Deno.test('overloaded preferred model fails over to the next catalog model', async () => {
  const calls: string[] = [];
  const mock: typeof fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/models?')) {
      return Response.json({ models: [
        { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
      ] });
    }
    if (String(url).includes('gemini-3.1-flash-lite')) {
      return Response.json({ error: { status: 'UNAVAILABLE', code: 503 } }, { status: 503 });
    }
    return Response.json({ candidates: [{ content: { parts: [{ text: 'report' }] } }] });
  };
  const result = await requestGeminiCompletion('synthetic-gemini-key', { messages: [] }, mock);
  assert(result.ok, 'fallback model should answer');
  assert(calls.some((url) => url.endsWith('/models/gemini-3.5-flash:generateContent')), 'must leave the overloaded model');
  assert(textFromGemini(await result.json()) === 'report', 'fallback report missing');
});

Deno.test('preserves failure when no supported Gemini model is accessible', async () => {
  let calls = 0;
  const mock: typeof fetch = async () => {
    calls++;
    return calls === 1
      ? Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 })
      : Response.json({ models: [{ name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] }] });
  };
  const result = await requestGeminiCompletion('synthetic-gemini-key', {}, mock);
  assert(result.status === 404 && calls === 2, 'must not invent model IDs or retry indefinitely');
});
