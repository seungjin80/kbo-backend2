# KBO 스코어 프록시 서버 (개인·비상업용)

프론트엔드 웹앱이 KBO 일정/스코어를 쓸 수 있도록, 서버가 대신 KBO 공식
영문 홈페이지(eng.koreabaseball.com)를 읽어와 JSON으로 바꿔주는 백엔드입니다.

## ⚠️ 먼저 꼭 읽어주세요

1. **KBO는 공식 공개 API를 제공하지 않습니다.** 이 프로젝트는 KBO
   웹페이지를 스크래핑합니다.
2. **크롤링한 데이터의 권리는 KBO(한국야구위원회)에 있습니다.** 개인
   학습/프로젝트 용도로만 쓰고, 상업적으로 사용하지 마세요.
3. **서버에 부담을 주지 마세요.** 캐시(5분)와 요청 사이 딜레이(150ms),
   요청 제한(분당 30회)을 넣어뒀습니다.

## ✅ 이번 버전에서 실제로 확인한 부분

Claude가 직접 아래 주소에 접속해서 응답을 확인했습니다:

```
https://eng.koreabaseball.com/Schedule/Scoreboard.aspx?searchDate=2025-10-26
```

이 주소는 **GET 쿼리 파라미터(searchDate)만으로 그 날짜의 전체 경기**
(팀명, 스코어, 진행상태 FINAL/BOT n/TOP n, 구장, 시작시각, 이닝별 점수표)를
보여줍니다. 실제로 2025-10-26 데이터가 정상적으로 나오는 것을 확인했습니다.

반면 `DailySchedule.aspx`(월별 페이지)는 ASP.NET의 postback 방식으로
동작해서, 단순 GET 파라미터로는 원하는 달을 선택할 수 없었습니다(이것도
직접 테스트해서 확인함). 그래서 이 스크래퍼는 **하루 단위 스코어보드를
여러 날짜에 걸쳐 반복 호출**해서 팀별 일정을 만드는 방식으로 설계했습니다.

## ⚠️ 그래도 남아있는 한계

- 확인 과정에서 받은 것은 "읽기 쉬운 텍스트로 정리된" 페이지 내용이었고,
  서버(axios)가 실제로 받는 **원본 HTML의 정확한 태그/클래스명**까지는
  확인하지 못했습니다.
- 그래서 `scraper.js`는 관찰된 텍스트 패턴(`"HANWHA 6 FINAL 9 DOOSAN"` 같은
  형태)을 정규식으로 찾는 방식을 기본으로 사용합니다. 이 방식은 정확한
  class명을 몰라도 동작할 가능성이 높지만, 페이지 레이아웃이 크게 바뀌면
  역시 깨질 수 있습니다.
- 하루 단위 요청이라, "앞으로 21일" 같은 짧은 기간은 빠르지만, 시즌 전체
  (`&year=`)를 처음 불러올 때는 요청이 많아(약 180~250개) 시간이 꽤
  걸립니다.

## 1. 설치 & 실행

```bash
npm install
npm start
# http://localhost:3000
```

## 2. 먼저 이렇게 확인해보세요

```bash
# 1) 서버가 떴는지
curl http://localhost:3000/api/health

# 2) 오늘 하루 전체 경기 스코어보드가 잘 나오는지
curl "http://localhost:3000/api/day?date=2026-08-14"

# 3) LG 트윈스의 앞으로 21일 일정
curl "http://localhost:3000/api/schedule?team=LG%20트윈스&days=21"
```

`/api/day`, `/api/schedule` 응답에서 `games` 배열이 비어 있거나 이상하면,
아래로 원본 HTML을 열어서 실제 구조를 보고 `scraper.js`의
`parseScoreboardHtml` 함수의 정규식/선택자를 조정해주세요.

```bash
curl "http://localhost:3000/api/debug/raw-html?date=2026-08-14" > raw.html
```

## 3. API

| 엔드포인트 | 설명 |
|---|---|
| `GET /api/day?date=YYYY-MM-DD` | 그 날짜의 전체 경기 스코어보드 |
| `GET /api/schedule?team=LG 트윈스&days=21` | 해당 팀의 앞으로 N일 일정/스코어 |
| `GET /api/schedule?team=LG 트윈스&year=2026` | 해당 팀의 연도 전체 (느림) |
| `GET /api/debug/raw-html?date=YYYY-MM-DD` | 선택자 확인용 원본 HTML |

## 4. 배포

Render / Railway / Fly.io 같은 무료 티어에 Node.js 앱으로 올릴 수 있습니다.
배포 후 `CORS_ORIGIN` 환경변수에 프론트엔드 주소를 넣어 아무 사이트나 이
서버를 호출하지 못하게 제한하는 것을 권장합니다.

## 5. 알림(30분 전 경기 알람)에 대해

이 서버는 데이터만 제공합니다. 앱이 꺼져 있을 때도 알림을 받으려면 서버
쪽 예약 작업(cron) + Web Push 구현이 추가로 필요합니다. 지금 프론트엔드는
탭이 열려 있는 동안만 알림이 오는 방식입니다.
