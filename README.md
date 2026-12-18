# 미감 연습

비슷하지만 느낌이 살짝 다른 이미지 두 장 중 하나를 연인이 각자 폰으로 고르고,
둘 다 고르면 서로의 선택·이유와 두 장의 차이 해설을 함께 보는 웹앱입니다.
기획 내용은 [SPEC.md](SPEC.md)에 있어요.

## 문제 종류
- **사진 색감·톤:** 같은 사진에 색온도·대비·채도·블랙 처리·밝기·스플릿 토닝·입자감·비네팅 중 하나만 다르게
- **구도·크롭:** 화면 비율·프레이밍·좌우 배치·위아래 여백 중 하나만 다르게
- **타이포그래피:** 청첩장·전시 포스터·카페·책 표지 카드의 자간·행간·서체·정렬·여백·크기 대비·굵기 중 하나만 다르게
- **배색:** 포스터·코디·방 일러스트의 포인트 색 온도·조합 방식·명도 대비·색의 맑기 중 하나만 다르게

한 문제에서는 항상 한 가지 축만 바뀌고, 두 쪽 모두 실제로 쓰이는 스타일 범위 안에서 만들어집니다.

## 구조
```
index.html          진입점
css/style.css       미니멀 갤러리 스타일
js/app.js           화면·라우팅·동기화
js/backend.js       Supabase RPC + 목업(?mock=1) 백엔드
js/generate.js      문제 생성 (시드 기반, 한 축만 변형)
js/axes.js          축 정의와 한국어 해설
js/tone.js          사진 보정 파이프라인 (캔버스)
js/render.js        문제를 화면 요소로 그리기
js/photos.js        무료 사진(picsum.photos) + 올린 사진
js/stats.js         일치율·취향 분석
vendor/supabase.js  supabase-js v2 UMD 빌드
supabase/migrations 테이블·RPC·저장소 정책
```

## 서버
- Supabase 프로젝트 `uri-ban-maeul`에 `aesthetic_` 접두사로 테이블 5개, RPC, 사진 버킷 `aesthetic-photos`를 추가했습니다.
- 테이블은 RLS로 직접 접근을 막고, 기기 토큰을 확인하는 RPC로만 읽고 씁니다.
- 상대가 아직 안 고른 문제의 선택은 서버에서 숨깁니다.
- 실시간 공개는 Supabase Realtime broadcast를 쓰고, 20초마다 한 번씩 다시 확인합니다.

## 로컬에서 보기
```
python3 -m http.server 8000
```
- 실제 서버: http://localhost:8000/
- 체험 모드: http://localhost:8000/?mock=1&as=1 과 ?mock=1&as=2 를 두 탭에 열면 서버 없이 두 사람을 흉내 낼 수 있어요.

## 배포 (GitHub Pages)
저장소 Settings → Pages → Source를 `Deploy from a branch`, 브랜치와 `/ (root)`로 지정하면 됩니다. 빌드 과정은 없습니다.
