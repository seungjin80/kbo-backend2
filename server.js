/**
 * server.js
 * -----------------------------------------------------------------------
 * 프론트엔드(웹앱)가 브라우저에서 바로 KBO 홈페이지를 호출하면 CORS에
 * 막히기 때문에, 이 서버가 대신 KBO 페이지를 스크래핑해서 우리 프론트가
 * 읽기 편한 JSON으로 다시 내려줍니다.
 *
 * 실행 방법
 *   1) npm install
 *   2) npm start           (기본 포트 3000)
 *   3) 프론트엔드 앱에서 API 주소를 http://localhost:3000 으로 설정
 * -----------------------------------------------------------------------
 */

const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const NodeCache = require('node-cache');
const scraper = require('./scraper');

const app = express();
const PORT = process.env.PORT || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

// 하루치 스코어보드 캐시 (5분). 진행중 경기는 자주 바뀔 수 있어 짧게 잡았습니다.
const dayCache = new NodeCache({ stdTTL: 300 });

app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' },
  })
);

app.get('/api/health', (req, res) => {
  res.json({ ok: true, teams: Object.keys(scraper.TEAM_INFO) });
});

/**
 * GET /api/day?date=2026-08-14
 * 하루치 전체 경기 스코어보드
 */
app.get('/api/day', async (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: 'date 쿼리 파라미터가 필요합니다 (YYYY-MM-DD).' });

  const cached = dayCache.get(date);
  if (cached) return res.json({ source: 'cache', date, games: cached });

  try {
    const games = await scraper.getDayScoreboard(date);
    dayCache.set(date, games);
    res.json({ source: 'live', date, games });
  } catch (err) {
    console.error('[day] 실패:', err.message);
    res.status(502).json({ error: 'KBO 페이지 조회 실패', detail: err.message });
  }
});

/**
 * GET /api/schedule?team=LG 트윈스&days=21
 * 해당 팀의 앞으로 N일(기본 21일) 일정 + 진행중/종료 경기는 스코어까지 포함
 * (연도 전체를 원하면 &year=2026 을 추가하세요. 요청 수가 많아 느립니다.)
 */
app.get('/api/schedule', async (req, res) => {
  const { team, days, year } = req.query;
  if (!team) return res.status(400).json({ error: 'team 쿼리 파라미터가 필요합니다.' });

  try {
    let games;
    if (year) {
      games = await scraper.getSeasonSchedule(team, Number(year));
    } else {
      games = await scraper.getUpcomingSchedule(team, Number(days) || 21);
    }
    res.json({ source: 'live', games });
  } catch (err) {
    console.error('[schedule] 실패:', err.message);
    res.status(502).json({
      error: 'KBO 페이지에서 일정을 가져오지 못했습니다. scraper.js 파싱 로직을 확인해주세요.',
      detail: err.message,
    });
  }
});

/**
 * GET /api/debug/raw-html?date=2026-08-14
 * 선택자를 맞추기 위해 원본 HTML을 그대로 확인하는 디버그용 엔드포인트.
 */
app.get('/api/debug/raw-html', async (req, res) => {
  const date = req.query.date;
  const path = date
    ? `/Schedule/Scoreboard.aspx?searchDate=${date}`
    : req.query.path || '/Schedule/Scoreboard.aspx';
  try {
    const html = await scraper.fetchRawHtml(path);
    res.type('text/plain').send(html);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`KBO proxy server running: http://localhost:${PORT}`);
});
