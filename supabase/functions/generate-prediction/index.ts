import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { requestGeminiCompletion, textFromGemini } from './gemini.ts';
import { headToHeadSection, omitUnsourcedHeadToHead, omitUnsourcedRoster, trustedHeadToHeadMeetings } from './facts.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const gameConfig: Record<string, { 
  roles: string[], 
  terms: string,
  sources: string,
}> = {
  'valorant': {
    roles: ['Duelist', 'Controller', 'Initiator', 'Sentinel'],
    terms: 'agents, abilities, spike, ults, dash, flash, smokes',
    sources: 'VLR.gg, Liquipedia Valorant',
  },
  'dota2': {
    roles: ['Carry', 'Mid', 'Offlane', 'Soft Support', 'Hard Support'],
    terms: 'heroes, lanes, gold diff, GPM, XPM, teamfights, Roshan',
    sources: 'Dotabuff, OpenDota, Liquipedia Dota 2',
  },
  'csgo': {
    roles: ['IGL', 'AWPer', 'Entry Fragger', 'Lurker', 'Support'],
    terms: 'maps, AWP duels, CT/T side, clutches, opening kills, HLTV rating',
    sources: 'HLTV.org, Liquipedia CS',
  },
  'lol': {
    roles: ['Top', 'Jungle', 'Mid', 'ADC', 'Support'],
    terms: 'champions, lanes, dragons, Baron, KDA, CS/min, vision score',
    sources: 'OP.GG, Leaguepedia, Games of Legends',
  }
};

function getGameSlug(game: string): string {
  const g = game.toLowerCase();
  if (g.includes('valorant') || g.includes('valo')) return 'valorant';
  if (g.includes('dota')) return 'dota2';
  if (g.includes('cs') || g.includes('counter')) return 'csgo';
  if (g.includes('lol') || g.includes('league')) return 'lol';
  return 'csgo';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { matchData } = await req.json();
    if (!matchData) throw new Error('Match data is required');

    const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY');
    if (!GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY not configured');
      return new Response(
        JSON.stringify({ error: 'Gemini API key not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const teamA = matchData.team1?.name || matchData.teamA || 'Team A';
    const teamB = matchData.team2?.name || matchData.teamB || 'Team B';
    const game = matchData.game || 'CS2';
    const gameSlug = getGameSlug(game);
    const config = gameConfig[gameSlug];
    const tournament = matchData.tournament || 'Unknown';
    const format = matchData.format || 'Bo3';
    const startTime = matchData.startTime || 'TBD';

    console.log('Starting Gemini prediction:', teamA, 'vs', teamB, '| Game:', game);

    const headToHeadMeetings = trustedHeadToHeadMeetings(matchData);
    const h2hSection = headToHeadSection(headToHeadMeetings);
    const mapStats = matchData.mapWinrates 
      ? JSON.stringify(matchData.mapWinrates, null, 2) 
      : 'Сгенерируй реалистичные проценты';
    const team1Recent = matchData.team1Recent?.length > 0 
      ? JSON.stringify(matchData.team1Recent, null, 2) 
      : 'Используй свои знания';
    const team2Recent = matchData.team2Recent?.length > 0 
      ? JSON.stringify(matchData.team2Recent, null, 2)
      : 'Используй свои знания';
    const rosterLine = (players: unknown) => {
      if (!Array.isArray(players)) return '';
      return players.flatMap((player) => {
        if (!player || typeof player !== 'object' || typeof player.name !== 'string' || !player.name.trim()) return [];
        const role = typeof player.role === 'string' && player.role && player.role !== 'Player' ? ` (${player.role})` : '';
        const rating = typeof player.rating === 'number' ? `, рейтинг Cito ${player.rating}` : '';
        return [`${player.name.trim()}${role}${rating}`];
      }).join(', ');
    };
    const team1Roster = rosterLine(matchData.team1?.players);
    const team2Roster = rosterLine(matchData.team2?.players);
    const suppliedRosters = [team1Roster && `${teamA}: ${team1Roster}`, team2Roster && `${teamB}: ${team2Roster}`]
      .filter(Boolean)
      .join('; ');
    const rosterLabel = matchData.rostersSource === 'cito'
      ? '📊 Составы загружены из Cito'
      : '📊 Составы загружены из переданных данных';
    const rosterSection = suppliedRosters
      ? `## 📊 Составы команд и ключевые игроки
В начале блока укажи: "${rosterLabel}"
Перечисли только игроков из блока «Составы»: ник, роль и рейтинг Cito, если он указан. Не добавляй бывших игроков, не меняй ники и не придумывай рейтинг, KDA или стиль, которых нет в этих данных. Не пиши, что состав взят с ${config.sources}.`
      : `## 📊 Составы команд и ключевые игроки
Не пиши этот раздел и не оставляй заголовок. Cito не передал состав. Не придумывай ники, роли, рейтинги, KDA и стиль игры. Не ссылайся на ${config.sources} как на источник состава.`;

    const systemPrompt = `Ты — лучший в мире русскоязычный аналитик киберспорта (стиль: launders + YNk + Thorin). 
Пиши подробно, убедительно, с драматургией и абзацами. Объём — минимум 1500 слов, но не за счёт выдуманных фактов. 
Не пиши "допустим", "предположим", "Игрок 1/2".
Личные встречи описывай только по переданному списку PandaScore или Cito. Если задание запрещает раздел истории, не пиши его и не упоминай прошлые очные матчи.
Составы описывай только по переданному списку. Если задание запрещает раздел составов, не пиши его и не называй игроков.
Адаптируй терминологию под ${game}: ${config.terms}.`;

    const userPrompt = `Сделай детальный анализ матча **${teamA}** vs **${teamB}** (${game}, ${tournament}, ${format}, ${startTime}).

Доступные данные:
- Карты: ${mapStats}
- Последние матчи ${teamA}: ${team1Recent}
- Последние матчи ${teamB}: ${team2Recent}
- Составы: ${suppliedRosters || 'не переданы'}

## ОБЯЗАТЕЛЬНАЯ СТРУКТУРА ОТЧЁТА:

${rosterSection}

${h2hSection}

## 🔥 Текущая форма и психология
(Последние 5 матчей каждой команды, тренды, тильт/мотивация)

## 🗺️ Разбор по картам
(Winrate на ключевых картах, дуэли, тактические особенности)

## 🎯 Тактика, пики и баны
(Map pool, perma-bans, ожидаемые стратегии)

## 📖 Сюжетные линии матча
(Драма, ривалри, мотивация, контекст турнира)

## 🏆 Финальный прогноз
(**${teamA} — XX% | ${teamB} — YY%** с обоснованием и ожидаемым счётом)

ФОРМАТ:
- Короткие абзацы (3–6 строк)
- **Жирный** для ников и процентов
- *Курсив* для эмоций
- Эмодзи умеренно (🔥⚡👀)
- НЕТ сырых таблиц с |
- Финальный прогноз выдели жирным: **${teamA} — XX% | ${teamB} — YY%**`;

    console.log('Sending request to Gemini API...');

    const response = await requestGeminiCompletion(GEMINI_API_KEY, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: 8192,
        temperature: 0.7,
    });

    if (!response.ok) {
      console.error('Gemini error status:', response.status);

      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: 'Превышен лимит запросов Gemini. Попробуйте позже.' }),
          { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      if (response.status === 402 || response.status === 401 || response.status === 403) {
        return new Response(
          JSON.stringify({ error: 'Ошибка авторизации Gemini. Проверьте API ключ.' }),
          { status: response.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({ error: response.status === 404
          ? 'В аккаунте Gemini нет доступной модели для прогноза. Проверьте доступ к моделям.'
          : 'Сервис прогнозов Gemini временно недоступен. Попробуйте позже.' }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const data = await response.json();
    console.log('Gemini response received');

    const rawReport = textFromGemini(data);
    if (!rawReport) throw new Error('Пустой ответ от Gemini');

    let report = omitUnsourcedRoster(
      omitUnsourcedHeadToHead(rawReport, headToHeadMeetings),
      Boolean(suppliedRosters),
    )
      .replace(/\|[^\n]*\|/g, '')
      .replace(/[-|]{4,}/g, '')
      .replace(/\n\s*\n\s*\n/g, '\n\n')
      .replace(/допустим|предположим|Игрок\s*\d/gi, '');

    console.log('Report length:', report.length, 'chars');

    // Extract probabilities
    let team1Probability = 50;
    let team2Probability = 50;

    const finalPredictionRegex = /\*\*([^—\*]+)\s*—\s*(\d+)\s*%\s*\|\s*([^—\*]+)\s*—\s*(\d+)\s*%\*\*/;
    const finalMatch = report.match(finalPredictionRegex);

    if (finalMatch) {
      team1Probability = parseInt(finalMatch[2]);
      team2Probability = parseInt(finalMatch[4]);
    } else {
      const probMatches = report.match(/(\d{1,3})\s*%/g) || [];
      if (probMatches.length >= 2) {
        const probs = probMatches.map((p: string) => parseInt(p.replace(/\s*%/, ''))).filter((p: number) => p > 0 && p <= 100);
        for (let i = 0; i < probs.length - 1; i++) {
          if (probs[i] + probs[i + 1] >= 95 && probs[i] + probs[i + 1] <= 105) {
            team1Probability = probs[i];
            team2Probability = probs[i + 1];
            break;
          }
        }
      }
    }

    const total = team1Probability + team2Probability;
    if (total !== 100 && total > 0) {
      team1Probability = Math.round((team1Probability / total) * 100);
      team2Probability = 100 - team1Probability;
    }

    report += `\n\n---\n\n**ФИНАЛЬНЫЙ ПРОГНОЗ ДЛЯ ДИАГРАММЫ:**\n**${teamA} — ${team1Probability}% | ${teamB} — ${team2Probability}%**`;

    console.log('Final:', team1Probability, '% vs', team2Probability, '%');

    return new Response(
      JSON.stringify({
        team1Probability,
        team2Probability,
        analysis: report,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in generate-prediction:', error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : 'Failed to generate prediction' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
