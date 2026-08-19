/**
 * scraper.js
 * -----------------------------------------------------------------------
 * KBO 공식 영문 홈페이지(eng.koreabaseball.com)의 "Scoreboard" 페이지를
 * 서버에서 대신 요청(axios)한 뒤 파싱(cheerio)해서 JSON으로 바꿔주는 모듈입니다.
 *
 * ✅ 이번 버전에서 실제로 확인한 것 (직접 페이지에 접속해 검증함)
 *   https://eng.koreabaseball.com/Schedule/Scoreboard.aspx?searchDate=YYYY-MM-DD
 *   위 주소는 GET 쿼리 파라미터(searchDate)만으로 "그 날짜의 전체 경기"를
 *   보여줍니다 (팀명, 스코어, 진행상태 FINAL/BOT n/TOP n, 구장, 시작시각,
 *   이닝별 점수표까지 포함). 실제로 이 주소에 접속해서 2025-10-26 자
 *   데이터를 확인했고, 정상적으로 그 날의 5경기 스코어보드가 나왔습니다.
 *
 *   반면 https://.../Schedule/DailySchedule.aspx 는 ASP.NET WebForms의
 *   postback(__doPostBack) 방식으로 월/팀을 바꾸기 때문에, 단순 GET 쿼리
 *   파라미터로는 원하는 달을 선택할 수 없었습니다 (직접 테스트해서 확인).
 *   그래서 이 스크래퍼는 "일자별 스코어보드"를 여러 날짜에 걸쳐 반복
 *   호출하는 방식으로 시즌 일정을 만듭니다.
 *
 * ⚠️ 그래도 남아있는 한계
 *   - 위 확인은 브라우저처럼 "읽기 쉬운 텍스트" 형태로 페이지 내용을
 *     가져온 것이고, 실제 서버(axios)가 받는 원본 HTML의 정확한 태그/
 *     클래스명까지는 확인하지 못했습니다. 그래서 아래 파싱 로직은
 *     "관찰된 텍스트 패턴"(예: "HANWHA 6 FINAL 9 DOOSAN")을 정규식으로
 *     찾는 방식과, 흔히 쓰이는 cheerio 선택자를 함께 시도하는 이중 전략을
 *     씁니다. 그래도 실제 배포 전에 /api/debug/raw-html 로 원본을 한 번
 *     확인하고 필요하면 조정해주세요.
 *   - 하루 단위 요청이라, 시즌 전체(약 6개월)를 처음 불러올 때는 요청
 *     수가 많습니다. 그래서 캐시 TTL을 길게 잡고, 요청 사이에 약간의
 *     딜레이를 둬서 KBO 서버에 부담을 주지 않도록 했습니다.
 *   - 개인/비상업적 용도로만 사용하세요.
 * -----------------------------------------------------------------------
 */

const axios = require('axios');
const cheerio = require('cheerio');

// 한국어 팀명 -> KBO 사이트에 표시되는 영문 팀명 -> 이미지/코드에 쓰이는 2글자 코드
// (2025-10-26 스코어보드 페이지를 직접 열어 이미지 파일명(ebl_h31_XX.png)으로 확인함)
const TEAM_INFO = {
  'LG 트윈스':    { display: 'LG',      code: 'LG' },
  '두산 베어스':  { display: 'DOOSAN',  code: 'OB' },
  'KT 위즈':      { display: 'KT',      code: 'KT' },
  'SSG 랜더스':   { display: 'SSG',     code: 'SK' },
  'NC 다이노스':  { display: 'NC',      code: 'NC' },
  '키움 히어로즈':{ display: 'KIWOOM',  code: 'WO' },
  '삼성 라이온즈':{ display: 'SAMSUNG', code: 'SS' },
  '롯데 자이언츠':{ display: 'LOTTE',   code: 'LT' },
  '한화 이글스':  { display: 'HANWHA',  code: 'HH' },
  'KIA 타이거즈': { display: 'KIA',     code: 'HT' },
};
const DISPLAY_TO_KOREAN = Object.fromEntries(
  Object.entries(TEAM_INFO).map(([kr, v]) => [v.display, kr])
);
const ALL_DISPLAY_NAMES = Object.values(TEAM_INFO).map((v) => v.display);

const BASE = 'https://eng.koreabaseball.com';

const https = require('https');

// ⚠️ 일부 Windows 환경(백신/보안 프로그램이 HTTPS를 가로채 검사하는 경우 등)에서는
// Node.js가 그 프로그램의 자체(self-signed) 인증서를 신뢰하지 못해
// "self-signed certificate in certificate chain" 에러가 납니다.
// 개인 로컬 서버에서만 쓰는 용도이므로 인증서 검증을 꺼서 우회합니다.
// (공인 인터넷에 배포하는 서버라면 이렇게 하면 안 됩니다 - 보안 위험)
const insecureAgent = new https.Agent({ rejectUnauthorized: false });

const client = axios.create({
  baseURL: BASE,
  timeout: 10000,
  httpsAgent: insecureAgent,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml',
  },
});

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 디버깅용: 원본 HTML을 그대로 반환 */
async function fetchRawHtml(path) {
  const { data } = await client.get(path);
  return data;
}

/**
 * 하루치 스코어보드를 가져와서 그날 열린 모든 경기를 파싱합니다.
 * @param {string} dateStr - 'YYYY-MM-DD'
 */
async function getDayScoreboard(dateStr) {
  const { data: html } = await client.get('/Schedule/Scoreboard.aspx', {
    params: { searchDate: dateStr },
  });
  return parseScoreboardHtml(html, dateStr);
}

/**
 * 스코어보드 HTML을 파싱합니다.
 *
 * ✅ 2026-08-19 실제 배포된 서버의 /api/debug/raw-html 로 원본 HTML을 직접
 * 확인해서 검증한 선택자입니다 (기존 텍스트 정규식 방식은 실제 구조와 달라
 * 작동하지 않았습니다). 실제 구조:
 *
 *   <div class="scoreboard_time">
 *     <span class="team_name">KT</span>                                <- 원정팀
 *     <span class="team_score"><span id="...AwayTeamScore_0">3</span></span>
 *     <span class="timer"><span id="...lblGameState_0">FINAL</span></span>
 *     <span class="team_score"><span id="...HomeTeamScore_0">5</span></span>
 *     <span class="team_name">LG</span>                                <- 홈팀
 *   </div>
 *   <div class="scoreboard_local"><span class="local_time">JAMSIL 19:00</span></div>
 *
 * - 경기 시작 전에는 점수 span이 비어있고, lblGameState 에는 "19:00"처럼
 *   시작 시각이 들어있습니다.
 * - 경기가 끝나면 lblGameState 에 "FINAL" 이 들어가고 점수가 채워집니다.
 * - .scoreboard_time 바로 다음에 오는 .scoreboard_local 이 그 경기의 구장/시각입니다.
 * - 그날 경기가 아예 없으면 .scoreboard_time 자체가 없습니다 (games: [] 가 정상).
 */
function parseScoreboardHtml(html, dateStr) {
  const $ = cheerio.load(html);
  const games = [];

  $('.scoreboard_time').each((_, el) => {
    const $el = $(el);
    const teamNames = $el
      .find('.team_name')
      .map((__, e) => $(e).text().trim())
      .get();
    if (teamNames.length < 2) return; // 구조가 예상과 다르면 스킵

    const awayScoreText = $el.find('[id*="AwayTeamScore"]').text().trim();
    const homeScoreText = $el.find('[id*="HomeTeamScore"]').text().trim();
    const gameStateText = $el.find('[id*="lblGameState"]').text().trim();

    const localDiv = $el.nextAll('.scoreboard_local').first();
    const localText = localDiv.find('.local_time').text().trim(); // 예: "JAMSIL 19:00"
    const localMatch = localText.match(/^(.*)\s(\d{1,2}:\d{2})$/);
    const venue = localMatch ? localMatch[1].trim() : localText;
    const gameTime = localMatch ? localMatch[2] : null;

    const away = DISPLAY_TO_KOREAN[teamNames[0]] || teamNames[0];
    const home = DISPLAY_TO_KOREAN[teamNames[1]] || teamNames[1];
    const started = awayScoreText !== '' || homeScoreText !== '';

    games.push({
      date: dateStr,
      away,
      home,
      awayScore: awayScoreText === '' ? null : Number(awayScoreText),
      homeScore: homeScoreText === '' ? null : Number(homeScoreText),
      status: gameStateText || null, // "19:00"(시작전) / "FINAL"(종료) / 이닝 정보(진행중) 등
      started,
      venue: venue || null,
      time: gameTime, // 'HH:MM'
    });
  });

  return games;
}

/**
 * 특정 팀의 향후 N일간 일정/스코어를 가져옵니다.
 * (전체 시즌을 매번 도는 대신, 개인용 알람 앱 목적에 맞게 "앞으로 N일"을 기본으로 함)
 */
async function getUpcomingSchedule(teamName, days = 21, startDate = new Date()) {
  const info = TEAM_INFO[teamName];
  if (!info) throw new Error(`알 수 없는 팀입니다: ${teamName}`);

  // 하루씩 순차 요청하면 21일 기준 8~10초 이상 걸려 프론트엔드 타임아웃(구버전 8초)보다
  // 오래 걸리는 문제가 있었습니다. 5일씩 묶어 병렬 요청해서 속도를 개선합니다.
  const CONCURRENCY = 5;
  const dateStrs = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    dateStrs.push(toDateStr(d));
  }

  const results = [];
  for (let i = 0; i < dateStrs.length; i += CONCURRENCY) {
    const batch = dateStrs.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (dateStr) => {
        try {
          return await getDayScoreboard(dateStr);
        } catch (err) {
          console.error(`[scraper] ${dateStr} 조회 실패:`, err.message);
          return [];
        }
      })
    );
    batchResults.forEach((dayGames) => {
      results.push(...dayGames.filter((g) => g.home === teamName || g.away === teamName));
    });
    if (i + CONCURRENCY < dateStrs.length) await sleep(200);
  }
  return results;
}

/**
 * 특정 연도(시즌) 전체를 가져오고 싶을 때 사용. 요청량이 많아 시간이 걸립니다.
 * 정규시즌 대략 3월~11월로 가정합니다.
 */
async function getSeasonSchedule(teamName, year) {
  const start = new Date(year, 2, 1); // 3월 1일
  const end = new Date(year, 10, 30); // 11월 30일
  const days = Math.round((end - start) / 86400000);
  return getUpcomingSchedule(teamName, days, start);
}

function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

module.exports = {
  TEAM_INFO,
  fetchRawHtml,
  getDayScoreboard,
  getUpcomingSchedule,
  getSeasonSchedule,
};
