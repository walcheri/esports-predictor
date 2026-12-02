import { secure, json, GateError } from '../_shared/security.ts';
import { runtime } from '../_shared/runtime.ts';
import { object, sourceId } from '../_shared/data.ts';
import { details } from '../_shared/providers.ts';
import { cardFromMatch, forecastFromCard } from './gemini.ts';
// Client-supplied statistics are never a trusted model input. Gemini may give an
// unverified opinion from the server-loaded match card. The calibrated probability
// stays null. Groq account-catalog recovery remains in ./groq.ts.
Deno.serve(secure('gemini', async (body, _paidFetch, _userId, pay) => {
  const input = object(body);
  if (Object.keys(input).some((key) => key !== 'matchId')) throw new GateError(400, 'UNTRUSTED_PREDICTION_INPUT');
  sourceId(typeof input.matchId === 'string' ? input.matchId.replace(/^pandascore:/, '') : input.matchId);
  const apiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  if (!apiKey) throw new GateError(503, 'PROVIDER_NOT_CONFIGURED');
  const match = await details(body, Deno.env.get('PANDA_SCORE_TOKEN') ?? '', pay('pandascore'));
  const card = cardFromMatch(match);
  if (!card) return json({ status: 'INSUFFICIENT_DATA', reason: 'VERIFIED_MATCH_SIDES_REQUIRED', probability: null });
  const result = await forecastFromCard(card, apiKey, pay('gemini'));
  if (!result.ok) {
    if (result.reason === 'PROVIDER_UNAVAILABLE') throw new GateError(503, 'PROVIDER_UNAVAILABLE');
    return json({ status: 'INSUFFICIENT_DATA', reason: result.reason, probability: null });
  }
  return json(result.opinion);
}, runtime((key) => Deno.env.get(key))));
