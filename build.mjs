// 펭귄 툴즈 정적 사이트 빌더 — 외부 패키지 없이 Node 18+ 만으로 dist/ 를 생성합니다. (툴 라이브러리는 src/assets/vendor/에 직접 둠)
// 사용: node build.mjs   (환경변수 SITE_URL, SITE_NAME, CONTACT_EMAIL, ADSENSE_CLIENT, GA_ID 로 설정 덮어쓰기)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import cfg from "./config.mjs";
const BUILD_V = Date.now().toString(36); // 자원 주소 버전(배포마다 바뀜) → 캐시된 옛 CSS·JS가 새 HTML과 섞이지 않음
import questions from "./content/questions.mjs";
import { renderDay, kstDate } from "./src/assets/daily.mjs";
import { EXAMCAT_PAGE } from "./content/examcat.mjs";
import { HELL_PAGE } from "./content/hell.mjs"; import { HC_PAGE } from "./content/hell-chosun.mjs"; import { RPG_PAGE } from "./content/rpg.mjs"; import { SAJU_PAGE } from "./content/saju.mjs"; // P2-84 짧은 이름을 페이지 머리에도 맞추려고 // P2-74 게임 이름은 src/assets/examcat-data.js NAME 한 곳

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist");
// ---------- P2-77 펭귄 오락실 하위 도메인 분리 ----------
// 페이지는 지금처럼 한 번에 만들고(주소 = 경로), 빌드 끝에서 경로로 나눔: 오락실·운세·투자 → dist-play(play.penguintools.kr), 나머지(툴) → dist.
// 본 사이트에 남는 옛 주소는 새 주소로 바로 가는 얇은 이동 쪽(noindex·광고 없음)이 됨. cfg.playUrl이 비면 나누지 않음(한 사이트, 전환 전 배포용)
const DIST_PLAY = path.join(ROOT, "dist-play");
const SPLIT = !!cfg.playUrl;
const PLAY_PREFIXES = ["/play/", "/arcade/", "/story/", "/brain/", "/fun/", "/invest/", "/me/", "/love/", "/luck/"];
const isPlayPath = (p) => PLAY_PREFIXES.some((x) => p.startsWith(x));
const load = async (n) => (await import(`./content/${n}.mjs`)).default;
const personality = await load("personality");
const tti = await load("tti");
const zodiac = await load("zodiac");
const guides = await load("guides");
const pages = await load("pages");
const toolText = await load("tools");
const PAY_RAW = await load("pay-rates-2026"); // P2-45 직장인 돈 계산기 요율(한 파일)
// P2-78 D절: 빌드 날짜(한국 시간, 시험용 BUILD_DATE=YYYY-MM-DD로 바꿀 수 있음)가 next.from(2027-01-01) 이후면 공식 확정된 2027년 요율로 자동 전환.
// 매일 00:01 재빌드(deploy.yml)라 1월 1일 0시 직후 첫 빌드부터 바뀜. 화면 「기준일」은 자리표시(TODAY_PH)로 넣고 빌드 끝에 날짜로 바꿈(페이지 지문은 날짜와 무관)
const BUILD_DAY = /^\d{4}-\d{2}-\d{2}$/.test(process.env.BUILD_DATE || "") ? process.env.BUILD_DATE : kstDate();
const TODAY_PH = "@@PT_TODAY@@";
function payFor(raw, day) {
  const N = raw.next;
  const fmt = (d) => d.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, "$1년 $2월 $3일");
  if (!N || day < N.from) return { ...raw, basis: day, switched: false, basisNote: `기준일 ${TODAY_PH} · ${raw.year}년 요율 기준(확인일 ${raw.checked}). ${N ? `이미 확정된 ${N.year}년 요율(${N.label})은 ${fmt(N.from)} 0시(한국 시간)부터 자동으로 적용돼요.` : ""}` };
  return { ...raw, year: N.year, checked: N.checked, basis: day, switched: true, pension: { ...raw.pension, ...N.pension }, health: { ...raw.health, ...N.health },
    sources: [...N.sources, ...raw.sources.filter((s) => !N.drop.includes(s.k))],
    basisNote: `기준일 ${TODAY_PH} · ${fmt(N.from)}부터 확정된 ${N.year}년 요율(${N.label})로 계산해요. ${N.pending}` };
}
const PAY = payFor(PAY_RAW, BUILD_DAY);
const PAY_2026 = payFor(PAY_RAW, "2026-12-31"); // 사용 예시 표의 화면 실측값(2026년 요율)과 대조용
const UNEMP_Y = Math.max(...Object.keys(PAY.unemp.dayCap).map(Number)); // 구직급여 상한이 확정된 마지막 이직 연도(2027 상한 개편은 미확정)
const OST = await load("tax-overseas-2026"); // P2-53 해외주식 양도소득세 요율·규칙(한 파일)
const HUBS = await load("hubs"); // P2-75 분류 허브 고유 안내(목록 앞)
const TOOL_EX = await load("tool-examples"); // P2-78 C절 툴 공통 틀(사용 예시 표·공식 출처·최종 검토일)
const TOOL_TESTS = await load("tool-tests"); // P2-75 툴 페이지 「이 툴을 시험한 방법」 한 줄
const UPDATES = await load("updates"); // P2-75 /updates/ 업데이트 기록

// ---------- 유틸 ----------
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fill = (s = "") => String(s).replaceAll("{{SITE}}", cfg.siteName).replaceAll("{{EMAIL}}", cfg.contactEmail).replaceAll("{{PLAY}}", cfg.playName).replaceAll("{{OPERATOR}}", cfg.operator); // P2-86 {{PLAY}}·{{OPERATOR}}: 오락실 소개 글을 pages.mjs로 옮기며 추가
const t = (s) => esc(fill(s));
// P2-86 소개 글(pages.mjs) 공통: 문자열이면 줄마다 <p>(예전 형식 그대로), [{ h, p, lv }] 배열이면 소제목(lv: 2 → h2, 기본 h3) + 문단, 문자열 배열이면 문단들.
// 문단 안 [이름](/pdf/)처럼 쓴 곳은 사이트 안 주소(/로 시작)일 때만 링크로 바꿈(없는 주소는 빌드 끝에서 경고)
const INTRO_LINKS = [];
const introP = (s) => fill(s).split(/\n+/).filter((x) => x.trim()).map((x) => `<p>${esc(x).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (m, name, to) => (INTRO_LINKS.push(to), `<a href="${u(to)}">${name}</a>`))}</p>`).join("");
const introHtml = (v) => (Array.isArray(v) ? v.map((b) => (typeof b === "string" ? introP(b) : `${b.h ? `<h${b.lv === 2 ? 2 : 3}>${t(b.h)}</h${b.lv === 2 ? 2 : 3}>` : ""}${introP(b.p || "")}`)).join("") : introP(v));
const u = (p) => cfg.basePath + p; // 사이트 내부 경로
const abs = (p) => cfg.siteUrl + p;
const textLen = (blocks = []) => blocks.reduce((n, b) => n + fill(b.p || b.a || b.text || "").trim().length, 0); // 공백 포함 글자 수
const sitemap = [];
const warnings = [];

function write(p, html) {
  const file = path.join(DIST, p.endsWith("/") ? p + "index.html" : p);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
  pageHtml.set(p, html); // P2-35 sitemap lastmod 계산용
}
const pageHtml = new Map();

// ---------- 사이트 구조 ----------
// P2-49 펭귄 오락실 = 게임만. 옛 오락실 카테고리 me(나의 성격)·love(나의 관계)·luck(나의 운)은 툴 카테고리 「운세·재미」(UCATS.fun, /fun/)로 합침
const CATS = {
  story: { name: "이야기 게임", icon: "", desc: "고르는 길에 따라 이야기와 엔딩이 달라져요. 몇 분이면 끝나는 것도 있고, 며칠에 나눠 하는 RPG도 있어요." },
  arcade: { name: "순발력 게임", icon: "", desc: "머리보다 손이 먼저 움직이는 짧은 게임이에요." },
};
// hook: 홈·추천 카드에 쓰는 짧은 한 줄 / meta: 소요 시간·분량
// 노출 순위(RANK): 홈 오락실 띠와 오락실 순서 참고값. 지금은 운영진 추정치이고, GA4·서치콘솔 데이터가 쌓이면 실측 노출 순으로 바꿉니다.
const TOOLS = [
  { id: "birthday", cat: "fun", path: "/fun/birthday/", icon: "🎂", title: "생일로 보는 나", h1: "생일로 보는 나 — 만 나이·띠·별자리 한 번에", desc: "생년월일만 넣으면 만 나이와 연 나이, 띠, 별자리가 나와요. 다음 생일까지 며칠 남았는지(D-day)도 세 줘요. 띠는 설날이 아니라 입춘 기준으로 나눠요.", hook: "생일만 넣으면 만 나이와 띠, 별자리가 바로 나와요.", meta: "10초" },
  { id: "personality", cat: "fun", path: "/fun/personality/", icon: "🧩", title: "16유형 성격 테스트", h1: "16유형 성격 테스트 — 20문항으로 보는 나의 성향", desc: "20개 문항에 다섯 단계로 답하면 16유형 중 나와 가까운 유형이 나와요. 4가지 축이 몇 대 몇인지도 보여요. 3~5분이면 끝나고 답은 저장하지 않아요.", hook: "20문항이면 네 가지 축이 몇 대 몇인지까지 나와요.", meta: "20문항 · 3분" },
  { id: "namematch", cat: "fun", path: "/fun/name-match/", icon: "💌", title: "이름 궁합 테스트", h1: "이름 궁합 테스트 — 획수로 보는 두 사람의 케미", desc: "두 사람 이름의 획수를 차례로 더해 가며 궁합 점수를 내요. 예전에 종이에 써 가며 하던 그 이름 궁합 놀이예요. 생일을 넣으면 별자리 원소 조합 이야기도 붙어요.", hook: "공책 귀퉁이에 획수 적어 가며 하던 그 궁합이에요.", meta: "이름 두 개" },
  { id: "today", cat: "fun", path: "/fun/today/", icon: "", title: "오늘의 띠별 운세", h1: "오늘의 띠별 운세 — 매일 자정에 바뀌는 12띠 하루 운세", desc: "열두 띠마다 오늘 하루 운세와 일·관계 팁이 나와요. 매일 한국 시간 자정에 새로 바뀌고, 출생 연도별 한마디와 행운의 색·숫자도 있어요. 띠는 입춘 기준으로 나눠요.", hook: "자정마다 새로 바뀌는 열두 띠 하루 운세.", meta: "매일 업데이트" },
  { id: "saju", cat: "fun", path: "/fun/saju/", icon: "", title: "무료 사주팔자", h1: "무료 사주팔자 — 만세력부터 올해 운세까지", desc: "생년월일시로 사주 여덟 글자를 계산해요. 오행·십신·대운에 연애운·재물운·직업운 등 6가지 운, 올해 운세까지 풀이가 나와요.", hook: "절기와 태어난 곳 경도까지 따지는 만세력. 연애운·재물운·취업운도 풀어 줘요.", meta: "생년월일시 · 1분" }, // P2-22
  { id: "tarot", cat: "fun", path: "/fun/tarot/", icon: "", title: "무료 타로", seo: "무료 타로 — 오늘의 타로, 연애 타로, 3장 타로 카드 점", h1: "무료 타로 — 오늘의 카드부터 과거·현재·미래 3장까지", desc: "질문을 고르고 카드를 섞은 다음, 엎어 둔 메이저 아르카나 22장 가운데서 골라 뒤집어요. 연애나 일처럼 고른 질문에 맞춘 풀이가 정방향·역방향별로 나오고, 결과는 이미지나 링크로 보낼 수 있어요.", hook: "질문 고르고 섞은 뒤, 22장 중에서 내 손으로 뒤집는 타로.", meta: "1장 · 3장", kw: "타로 타로 카드 타로카드 무료 타로 무료 타로점 타로점 타로 점 오늘의 타로 오늘의 타로 카드 오늘의 카드 연애 타로 연애운 타로 재물 타로 금전운 직장 타로 학업 타로 타로 운세 3장 타로 쓰리카드 과거 현재 미래 메이저 아르카나 정방향 역방향 타로 카드 의미 타로 해석 카드 점 tarot" }, // P2-58
  { id: "reaction", cat: "arcade", path: "/arcade/reaction/", icon: "⚡", title: "반응속도 게임", h1: "반응속도 게임 — 초록색이 되는 순간 터치!", desc: "빨간 화면이 초록색으로 바뀌는 순간을 다섯 번 잡아 보세요. 평균 기록으로 번개부터 나무늘보까지 일곱 등급이 나오고, 내 최고 기록은 이 기기에 남아요.", hook: "초록색이 되는 순간 누르기. 다섯 번 평균으로 등급이 나와요.", meta: "터치 5번" },
  { id: "rpg", cat: "story", path: "/story/penguin-rpg/", icon: "", title: "펭귄 RPG 뽀득이와 오색 연", h1: "펭귄 RPG — 뽀득이와 오색 연", desc: "색을 잃은 얼음 군도에서 펭귄 뽀득이가 오색 실 네 가닥을 찾아 떠나는 턴제 RPG예요. 지역 4곳에 보스 5마리, 동료는 2명이고 끝까지 약 1시간 걸려요. 진행은 자동 저장돼요.", hook: "색을 잃은 얼음 군도, 오색 실을 찾아 떠나는 1시간 모험.", meta: "턴제 RPG · 약 1시간 · 자동 저장" },
  { id: "stack", cat: "arcade", path: "/arcade/stack/", icon: "", title: "블록 쌓기 게임", h1: "블록 쌓기 게임 — 탭 한 번으로 높이 쌓기", desc: "좌우로 움직이는 블록을 탭해서 멈춰 쌓아요. 아래 블록과 겹친 만큼만 남으니, 어긋날수록 블록이 좁아지죠. 딱 맞추면 PERFECT가 뜨고, 최고 기록은 이 기기에 남아요.", hook: "탭 한 번에 한 층. 딱 맞추면 PERFECT.", meta: "탭 · Space" },
  { id: "mines", cat: "arcade", path: "/arcade/minesweeper/", icon: "", title: "지뢰찾기", seo: "지뢰찾기 — 무료 온라인 지뢰 찾기 게임 (초급·중급·고급)", h1: "지뢰찾기 — 첫 칸은 언제나 안전한 무료 지뢰 찾기", desc: "숫자를 단서로 지뢰를 피해 모든 칸을 여는 퍼즐 게임이에요. 초급 9×9, 중급 16×16, 고급 16×30에 사용자 지정 판도 있고, 첫 칸은 언제나 안전해요. 휴대폰에서는 깃발 모드나 길게 누르기로 깃발을 꽂아요. 난이도별 최고 기록은 이 기기에 남아요.", hook: "숫자 보고 지뢰 피하기. 첫 칸은 언제나 안전해요.", meta: "초급 · 중급 · 고급", kw: "지뢰찾기 지뢰 찾기 지뢰 찾기 게임 지뢰찾기 게임 무료 지뢰찾기 온라인 지뢰찾기 지뢰찾기 하기 지뢰찾기 초급 중급 고급 지뢰 게임 퍼즐 게임 minesweeper mine sweeper" }, // P2-60
  { id: "life", cat: "story", path: "/story/life/", icon: "", title: "Life Game", seo: "Life Game — 인생 시뮬레이션 게임, 진학·결혼·직업을 직접 고르기", h1: "Life Game — 진학·결혼·직업, 갈림길을 직접 고르는 인생 게임", desc: "한 사람이 되어 일생을 살아 보는 도트 이야기 게임이에요. 진학이나 결혼, 이직 같은 갈림길을 시간 제한 없이 직접 골라요. 고른 길에 맞는 장면과 엔딩, 내 인생 연표가 나와요.", hook: "결혼할까, 창업할까? 터닝포인트를 직접 고르는 인생.", meta: "5~10분 · 터닝포인트 9번" },
  { id: "hell", cat: "arcade", path: "/arcade/hell-31/", icon: "", title: "지옥에서 살아남기", h1: "지옥에서 살아남기 — Hell Survival 31", desc: "A와 B 중 하나는 살고 하나는 죽는 31단계 병맛 선택 게임. 죽는 장면 31종이 사망 도감에 모이고, 제일 어이없던 죽음은 「가장 억울한 죽음」 카드로 남길 수 있어요. 한 판은 3~5분이면 끝나요.", hook: "A/B 중 하나는 즉사. 상식대로 고르면 대개 죽는 31단계.", meta: "31단계 · 3~5분" }, // P2-27
  { id: "hellchosun", cat: "story", path: "/story/hell-chosun/", icon: "", title: "헬조선에서 살아남기", h1: "헬조선에서 살아남기 — 0세부터 80세까지 40단계", desc: "자산·체력·멘탈·눈치를 지키면서 0세부터 80세까지 40단계를 버텨야 해요. 상식대로 고르면 대개 망하는 병맛 인생 생존 게임이고, 사망 도감은 44장, 엔딩은 4종이에요. 다음 생으로 넘어가면 유산 보너스도 붙고요.", hook: "자산·체력·멘탈·눈치 중 하나라도 바닥나면 끝. 80세까지 버티기.", meta: "40단계 · 15~30분" }, // P2-28
  { id: "fortune2027", cat: "fun", path: "/fun/fortune-2027/", icon: "", title: "2027 신년운세", seo: "2027 신년운세 — 정미년 띠별 운세 12띠", h1: "2027 신년운세 — 정미년 붉은 양의 해, 12띠 한 해 운세", desc: "2027년 정미년(붉은 양의 해) 띠별 신년운세예요. 출생 연도를 넣거나 12띠 중 내 띠를 고르면 한 해 흐름과 일·관계·마음 관리, 작은 행운 팁이 나와요.", hook: "정미년 붉은 양의 해, 내 띠의 한 해 흐름.", meta: "12띠", kw: "신년운세 신년 운세 2027 운세 2027년 운세 2027 신년운세 2027 띠별 운세 띠별 운세 띠 운세 새해 운세 올해 운세 내년 운세 정미년 정미년 운세 붉은 양의 해 양띠 해 쥐띠 소띠 호랑이띠 토끼띠 용띠 뱀띠 말띠 양띠 원숭이띠 닭띠 개띠 돼지띠 12띠 운세 무료 신년운세" }, // P2-86 대표님: 2027 신년운세(허브 + 띠별 12쪽)
  { id: "draw", cat: "fun", path: "/fun/ladder/", icon: "", title: "사다리타기 · 돌림판 · 제비뽑기", seo: "사다리타기 · 돌림판 · 제비뽑기 — 무료 온라인 뽑기", h1: "사다리타기 · 돌림판 · 제비뽑기 — 커피 내기, 점심 메뉴 정하기", desc: "참가자와 결과 항목을 넣고 사다리타기, 돌림판, 제비뽑기 중 하나로 정해요. 공정성 링크를 열면 같은 결과가 그대로 다시 재생되고, 결과는 이미지로 저장할 수 있어요.", hook: "커피 내기나 점심 메뉴 정할 때. 공정성 링크를 열면 같은 결과가 다시 나와요.", meta: "사다리 · 돌림판 · 제비", kw: "사다리타기 사다리 게임 돌림판 룰렛 돌리기 제비뽑기 랜덤 뽑기 추첨 커피 내기 점심 메뉴 정하기 청소 당번 발표 순서 복불복" }, // P2-44
  { id: EXAMCAT_PAGE.id, cat: "arcade", path: EXAMCAT_PAGE.path, icon: "", title: EXAMCAT_PAGE.title, seo: EXAMCAT_PAGE.seo, h1: EXAMCAT_PAGE.h1, desc: EXAMCAT_PAGE.desc, hook: EXAMCAT_PAGE.hook, meta: EXAMCAT_PAGE.meta, kw: "AI 부정행위 게임 AI 치팅 게임 커닝 게임 시험 게임 감독관 피하기 눈치 게임 고양이 게임 풍자 게임 무료 브라우저 게임" }, // P2-74 원고·검사는 content/examcat.mjs
];
// 카드 그림(인라인 SVG). 이모지 대신 사이트 고유 그림을 씁니다.
const K = "#141414", W = "#fff", RED = "#e5372b", YEL = "#ffc21a", GRN = "#1e9e5a";
const sv = (inner) => `<svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">${inner}</svg>`;
const ART = {
  birthday: sv(`<rect x="18" y="24" width="84" height="80" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M18 32a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8v14H18z" fill="${RED}" stroke="${K}" stroke-width="4"/><rect x="36" y="14" width="8" height="20" rx="4" fill="${K}"/><rect x="76" y="14" width="8" height="20" rx="4" fill="${K}"/><g fill="${K}">${[30, 48, 66, 84].flatMap((x) => [58, 74, 90].map((y) => `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx="2"/>`)).join("")}</g><circle cx="66" cy="74" r="11" fill="none" stroke="${RED}" stroke-width="4"/>`),
  personality: sv(`<rect x="18" y="18" width="40" height="40" rx="6" fill="${YEL}" stroke="${K}" stroke-width="4"/><circle cx="82" cy="38" r="20" fill="${W}" stroke="${K}" stroke-width="4"/><rect x="18" y="62" width="40" height="40" rx="6" fill="${K}" stroke="${K}" stroke-width="4"/><path d="M62 102 82 62l20 40z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/>`),
  namematch: sv(`<circle cx="47" cy="60" r="28" fill="${W}"/><circle cx="73" cy="60" r="28" fill="${YEL}"/><path d="M60 35.2A28 28 0 0 1 60 84.8 28 28 0 0 1 60 35.2z" fill="${K}"/><circle cx="47" cy="60" r="28" fill="none" stroke="${K}" stroke-width="4"/><circle cx="73" cy="60" r="28" fill="none" stroke="${K}" stroke-width="4"/>`),
  saju: sv(`<rect x="14" y="16" width="92" height="88" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M37 16v88M60 16v88M83 16v88M14 60h92" stroke="${K}" stroke-width="3"/><text x="25.5" y="49" font-size="20" font-weight="800" text-anchor="middle" fill="${GRN}" font-family="serif">甲</text><text x="48.5" y="49" font-size="20" font-weight="800" text-anchor="middle" fill="${RED}" font-family="serif">丙</text><text x="71.5" y="49" font-size="20" font-weight="800" text-anchor="middle" fill="${K}" font-family="serif">戊</text><text x="94.5" y="49" font-size="20" font-weight="800" text-anchor="middle" fill="${YEL}" font-family="serif">庚</text><text x="25.5" y="92" font-size="20" font-weight="800" text-anchor="middle" fill="${K}" font-family="serif">子</text><text x="48.5" y="92" font-size="20" font-weight="800" text-anchor="middle" fill="${RED}" font-family="serif">午</text><text x="71.5" y="92" font-size="20" font-weight="800" text-anchor="middle" fill="${GRN}" font-family="serif">寅</text><text x="94.5" y="92" font-size="20" font-weight="800" text-anchor="middle" fill="${K}" font-family="serif">申</text>`), // P2-22
  today: sv(`<path d="M30 84a30 30 0 0 1 60 0z" fill="${YEL}" stroke="${K}" stroke-width="4"/><path d="M22.4 70.3 11.1 66.2M37.1 51.2l-6.9-9.8M60 44V32M82.9 51.2l6.9-9.8M97.6 70.3l11.3-4.1" stroke="${RED}" stroke-width="6" stroke-linecap="round"/><path d="M12 84h96M30 96h22M68 96h22M44 107h32" stroke="${K}" stroke-width="4" stroke-linecap="round"/>`),
  rpg: sv(`<path d="M60 10l38 38-38 38-38-38z" fill="${YEL}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M60 10v76M22 48h76" stroke="${K}" stroke-width="3"/><path d="M60 86c-6 8 4 12-2 20" fill="none" stroke="${RED}" stroke-width="4" stroke-linecap="round"/><circle cx="60" cy="48" r="13" fill="${K}"/><path d="M60 42c-2-3-8-3-9 2-1 5 3 10 9 10s10-5 9-10c-1-5-7-5-9-2z" fill="${W}"/><path d="M58 50h4l-2 2.5z" fill="${YEL}"/>`),
  mines: sv(`<rect x="10" y="10" width="100" height="100" rx="12" fill="#f2f1ec" stroke="${K}" stroke-width="4"/>${[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => { const open = (r + c) % 2 === 0 || (r === 2 && c === 1); return `<rect x="${17 + c * 30}" y="${17 + r * 30}" width="26" height="26" rx="5" fill="${open ? W : "#ffd75e"}" stroke="${K}" stroke-width="3"/>`; })).join("")}<text x="30" y="39" font-size="20" font-weight="900" text-anchor="middle" fill="#2346d8" font-family="sans-serif">1</text><text x="90" y="39" font-size="20" font-weight="900" text-anchor="middle" fill="${GRN}" font-family="sans-serif">2</text><text x="30" y="99" font-size="20" font-weight="900" text-anchor="middle" fill="${RED}" font-family="sans-serif">3</text><path d="M56 19v20" stroke="${K}" stroke-width="3.5" stroke-linecap="round"/><path d="M58 20l13 5-6 2 6 2-13 5z" fill="${RED}" stroke="${K}" stroke-width="2" stroke-linejoin="round"/><g transform="translate(90 90)"><path d="M0-14V14M-14 0H14" stroke="${K}" stroke-width="4" stroke-linecap="round"/><path d="M-10-10 10 10M10-10-10 10" stroke="${K}" stroke-width="3" stroke-linecap="round"/><circle r="9" fill="${K}"/><circle r="3.6" fill="${YEL}"/></g>`), // P2-60 판 3×3(열린 칸 숫자 1·2·3, 깃발, 지뢰) — 직접 그림
  stack: sv(`<rect x="22" y="84" width="76" height="18" rx="4" fill="${RED}" stroke="${K}" stroke-width="4"/><rect x="30" y="64" width="62" height="18" rx="4" fill="${YEL}" stroke="${K}" stroke-width="4"/><rect x="36" y="44" width="50" height="18" rx="4" fill="${W}" stroke="${K}" stroke-width="4"/><rect x="50" y="18" width="50" height="18" rx="4" fill="${GRN}" stroke="${K}" stroke-width="4"/><path d="M16 27h22M24 20l-8 7 8 7" fill="none" stroke="${K}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`),
  reaction: sv(`<rect x="51" y="10" width="18" height="10" rx="3" fill="${YEL}"/><rect x="57" y="18" width="6" height="10" fill="${W}"/><circle cx="60" cy="68" r="38" fill="${W}"/><path d="M60 68V38a30 30 0 0 1 21.2 8.8z" fill="${GRN}"/><circle cx="60" cy="68" r="30" fill="none" stroke="${K}" stroke-width="3" stroke-dasharray="2 13.7"/><path d="M60 68 78 50" stroke="${RED}" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="68" r="5" fill="${K}"/>`),
  life: sv(`<path d="M34 16h52M34 104h52" stroke="${K}" stroke-width="6" stroke-linecap="round"/><path d="M40 18h40c0 22-18 30-18 42s18 20 18 42H40c0-22 18-30 18-42S40 40 40 18z" fill="${W}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M47 30h26q-6 14-13 21-7-7-13-21z" fill="${YEL}"/><path d="M60 54v40" stroke="${YEL}" stroke-width="3"/><path d="M45 101q15-20 30 0z" fill="${RED}"/>`),
  hell: sv(`<path d="M60 8c8 18 30 26 30 52a30 30 0 0 1-60 0c0-14 8-20 12-30 4 8 8 10 10 10-2-12 2-22 8-32z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M42 64a18 18 0 0 1 36 0v10l-6 4v8H48v-8l-6-4z" fill="${W}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><circle cx="52" cy="66" r="5" fill="${K}"/><circle cx="68" cy="66" r="5" fill="${K}"/><path d="M60 72l-3 5h6z" fill="${K}"/><path d="M54 86v-6M60 86v-6M66 86v-6" stroke="${K}" stroke-width="3"/><rect x="74" y="88" width="38" height="24" rx="5" fill="${YEL}" stroke="${K}" stroke-width="4"/><text x="93" y="107" font-size="18" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">31</text>`), // P2-27
  examcat: sv(`<path d="M30 44 26 14l22 16M90 44l4-30-22 16" fill="#f5a85c" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><ellipse cx="60" cy="58" rx="38" ry="32" fill="#f5a85c" stroke="${K}" stroke-width="4"/><path d="M24 44h72" stroke="${W}" stroke-width="9"/><path d="M24 44h72" stroke="${K}" stroke-width="1" opacity=".2"/><circle cx="46" cy="60" r="5" fill="${K}"/><path d="M68 60h10" stroke="${K}" stroke-width="4" stroke-linecap="round"/><path d="M56 70h8l-4 4z" fill="${RED}"/><rect x="74" y="74" width="30" height="40" rx="6" fill="#222837" stroke="${K}" stroke-width="3"/><rect x="79" y="80" width="20" height="26" rx="3" fill="#9ff0ff"/><text x="89" y="98" font-size="12" font-weight="900" text-anchor="middle" fill="#163049" font-family="sans-serif">AI</text><path d="M10 100 34 80" stroke="${RED}" stroke-width="5" stroke-linecap="round" stroke-dasharray="6 5"/>`), // P2-74 윙크하는 고양이 수험생 + AI 폰 + 감독관 시선(점선)
  hellchosun: sv(`<rect x="14" y="70" width="92" height="36" rx="4" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M14 70l46-40 46 40" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><rect x="30" y="80" width="18" height="16" fill="${YEL}" stroke="${K}" stroke-width="3"/><rect x="72" y="80" width="18" height="26" fill="${K}"/><path d="M20 26h22M31 16v20" stroke="${K}" stroke-width="5" stroke-linecap="round"/><text x="90" y="36" font-size="18" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">80</text>`), // P2-28
  // 실용 툴 그림: 접힌 귀퉁이가 있는 문서(doc) 조합
  pdfmerge: sv(`${doc(14, 14, 40, 52, W)}${doc(30, 26, 40, 52, YEL)}<path d="M74 60h14" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M84 52l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>${doc(66, 52, 40, 54, RED)}<text x="86" y="90" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text>`),
  pdfsplit: sv(`${doc(16, 16, 54, 72, RED)}<text x="43" y="60" font-size="16" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text><path d="M8 96h104" stroke="${K}" stroke-width="4" stroke-dasharray="7 6"/>${doc(56, 58, 30, 40, W)}${doc(80, 66, 30, 40, YEL)}`),
  img2pdf: sv(`<rect x="12" y="20" width="56" height="48" rx="6" fill="${W}" stroke="${K}" stroke-width="4"/><circle cx="28" cy="36" r="6" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M16 64l16-14 10 8 12-12 12 18z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><path d="M40 82h16" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M52 74l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>${doc(64, 46, 44, 60, RED)}<text x="86" y="84" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text>`),
  hwpview: sv(`${doc(14, 10, 62, 84, W)}<rect x="24" y="22" width="34" height="24" rx="4" fill="${GRN}" stroke="${K}" stroke-width="3"/><text x="41" y="40" font-size="17" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">한</text><path d="M24 58h36M24 68h28" stroke="${K}" stroke-width="4" stroke-linecap="round"/><circle cx="80" cy="76" r="17" fill="${YEL}" stroke="${K}" stroke-width="5"/><path d="M92 88l16 16" stroke="${K}" stroke-width="8" stroke-linecap="round"/>`), // P2-64 한글 문서 + 돋보기
  docx2pdf: sv(`${doc(10, 18, 46, 62, W)}<rect x="17" y="30" width="30" height="22" rx="4" fill="#2b5cd6" stroke="${K}" stroke-width="3"/><text x="32" y="47" font-size="16" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">W</text><path d="M20 62h24" stroke="${K}" stroke-width="4" stroke-linecap="round"/><path d="M56 88h12" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M64 80l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>${doc(66, 40, 44, 66, RED)}<text x="88" y="80" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text>`), // P2-65 워드 → PDF
  hwp2pdf: sv(`${doc(10, 18, 46, 62, W)}<rect x="17" y="30" width="30" height="22" rx="4" fill="${GRN}" stroke="${K}" stroke-width="3"/><text x="32" y="47" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">한</text><path d="M20 62h24" stroke="${K}" stroke-width="4" stroke-linecap="round"/><path d="M56 88h12" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M64 80l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>${doc(66, 40, 44, 66, RED)}<text x="88" y="80" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text>`), // P2-64 한글 → PDF
  imgcompress: sv(`<rect x="22" y="22" width="76" height="76" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><circle cx="44" cy="46" r="8" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M28 92l22-22 14 12 14-16 16 26z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><g fill="none" stroke="${RED}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8l14 14M22 10v12H10"/><path d="M112 8 98 22M98 10v12h12"/><path d="M8 112l14-14M22 110V98H10"/><path d="M112 112 98 98M98 110V98h12"/></g>`),
  charcount: sv(`<rect x="16" y="14" width="66" height="88" rx="6" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M28 34h42M28 48h42M28 62h30M28 76h38" stroke="${K}" stroke-width="4" stroke-linecap="round"/><rect x="58" y="70" width="50" height="34" rx="8" fill="${YEL}" stroke="${K}" stroke-width="4"/><text x="83" y="94" font-size="17" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">123</text>`),
  dday: sv(`<rect x="14" y="22" width="92" height="82" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M14 30a8 8 0 0 1 8-8h76a8 8 0 0 1 8 8v16H14z" fill="${GRN}" stroke="${K}" stroke-width="4"/><rect x="34" y="12" width="8" height="20" rx="4" fill="${K}"/><rect x="78" y="12" width="8" height="20" rx="4" fill="${K}"/><text x="60" y="90" font-size="30" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">D-7</text>`),
  age: sv(`<rect x="22" y="44" width="76" height="60" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M22 66c10 8 19 8 25 0s16-8 25 0 17 8 26 0" fill="none" stroke="${RED}" stroke-width="5"/><path d="M40 44V30M60 44V26M80 44V30" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M40 22q4 5 0 8-4-3 0-8zM60 18q4 5 0 8-4-3 0-8zM80 22q4 5 0 8-4-3 0-8z" fill="${YEL}" stroke="${K}" stroke-width="2"/><text x="60" y="96" font-size="20" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">만 30</text>`),
  pyeong: sv(`<path d="M18 52 60 18l42 34v52H18z" fill="${W}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><rect x="34" y="60" width="52" height="32" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M34 100h52M34 96v8M86 96v8" stroke="${RED}" stroke-width="4"/><text x="60" y="82" font-size="15" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">㎡↔평</text>`),
  timer: sv(`<circle cx="60" cy="66" r="40" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M60 66V36A30 30 0 0 1 86 51z" fill="${YEL}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><path d="M50 14h20M60 14v12M92 30l8-8" stroke="${K}" stroke-width="6" stroke-linecap="round"/><path d="M60 66 74 82" stroke="${RED}" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="66" r="5" fill="${K}"/>`),
  stopwatch: sv(`<circle cx="60" cy="68" r="38" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M52 14h16M60 14v16" stroke="${K}" stroke-width="6" stroke-linecap="round"/><path d="M60 68V42" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M60 68 80 78" stroke="${GRN}" stroke-width="5" stroke-linecap="round"/><circle cx="60" cy="68" r="5" fill="${RED}"/><path d="M34 58h-8M34 78h-8M94 58h-6" stroke="${K}" stroke-width="3" stroke-linecap="round"/><text x="60" y="104" font-size="12" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">LAP</text>`),
  family: sv(`<path d="M14 24h56a8 8 0 0 1 8 8v26a8 8 0 0 1-8 8H38l-14 12V66h-10a8 8 0 0 1-8-8V32a8 8 0 0 1 8-8z" fill="${YEL}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M50 52h56a8 8 0 0 1 8 8v26a8 8 0 0 1-8 8h-10v12L82 94H50a8 8 0 0 1-8-8V60a8 8 0 0 1 8-8z" fill="${W}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><text x="78" y="80" font-size="15" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">7942</text><path d="M22 40h40M22 50h26" stroke="${K}" stroke-width="4" stroke-linecap="round"/>`),
  pdf2img: sv(`${doc(10, 14, 48, 64, RED)}<text x="34" y="54" font-size="15" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">PDF</text><path d="M52 90h12" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M60 82l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><rect x="66" y="50" width="44" height="56" rx="6" fill="${W}" stroke="${K}" stroke-width="4"/><circle cx="80" cy="66" r="6" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M70 100l12-14 8 6 8-10 8 18z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/>`),
  removebg: sv(`<rect x="14" y="14" width="92" height="92" rx="8" fill="${W}"/><g fill="#d6d6d6">${[0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].filter((c) => (r + c) % 2).map((c) => `<rect x="${14 + c * 23}" y="${14 + r * 23}" width="23" height="23"/>`)).join("")}</g><rect x="14" y="14" width="92" height="92" rx="8" fill="none" stroke="${K}" stroke-width="4"/><path d="M60 30c-13 0-22 10-22 24 0 9 4 15 9 19l-5 21h36l-5-21c5-4 9-10 9-19 0-14-9-24-22-24z" fill="${YEL}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M60 22c-19 0-30 14-30 32 0 10 4 17 9 22l-6 24h54l-6-24c5-5 9-12 9-22 0-18-11-32-30-32z" fill="none" stroke="${RED}" stroke-width="4" stroke-dasharray="7 6" stroke-linejoin="round"/>`), // P2-26
  tarot: sv(`<rect x="16" y="22" width="52" height="80" rx="7" fill="${K}" stroke="${K}" stroke-width="4" transform="rotate(-12 42 62)"/><path d="M42 44l12 18-12 18-12-18z" fill="${RED}" stroke="${YEL}" stroke-width="3" stroke-linejoin="round" transform="rotate(-12 42 62)"/><rect x="50" y="16" width="54" height="88" rx="7" fill="${W}" stroke="${K}" stroke-width="4" transform="rotate(8 77 60)"/><g transform="rotate(8 77 60)"><rect x="57" y="26" width="40" height="56" rx="4" fill="#2346d8" stroke="${K}" stroke-width="3"/><path d="M77 38l4 11 11 4-11 4-4 11-4-11-11-4 11-4z" fill="${YEL}" stroke="${K}" stroke-width="2.5" stroke-linejoin="round"/><path d="M64 93h26" stroke="${K}" stroke-width="4" stroke-linecap="round"/></g>`), // P2-58 엎은 카드(뒷면) + 별 카드(앞면)
  fortune2027: sv(`<rect x="16" y="20" width="88" height="84" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M16 28a8 8 0 0 1 8-8h72a8 8 0 0 1 8 8v14H16z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M38 12v16M82 12v16" stroke="${K}" stroke-width="5" stroke-linecap="round"/><text x="60" y="88" text-anchor="middle" font-family="system-ui,sans-serif" font-size="34" font-weight="900" fill="${K}">27</text>`), // P2-86 달력(빨간 머리) + 27
  draw: sv(`<path d="M18 14v92M48 14v92" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M18 34h30M18 60h30M18 86h30" stroke="${RED}" stroke-width="5" stroke-linecap="round"/><circle cx="84" cy="72" r="28" fill="${W}"/><path d="M84 72V44a28 28 0 0 1 24.2 14z" fill="${YEL}"/><path d="M84 72l24.2 14A28 28 0 0 1 84 100z" fill="${GRN}"/><path d="M84 72 59.8 86A28 28 0 0 1 59.8 58z" fill="${RED}"/><circle cx="84" cy="72" r="28" fill="none" stroke="${K}" stroke-width="4"/><circle cx="84" cy="72" r="4" fill="${K}"/><path d="M78 32h12l-6 11z" fill="${K}"/>`), // P2-44
  imgmerge: sv(`<rect x="30" y="10" width="60" height="32" rx="5" fill="${YEL}" stroke="${K}" stroke-width="4"/><rect x="30" y="44" width="60" height="32" rx="5" fill="${GRN}" stroke="${K}" stroke-width="4"/><rect x="30" y="78" width="60" height="32" rx="5" fill="${W}" stroke="${K}" stroke-width="4"/><circle cx="46" cy="94" r="6" fill="${RED}"/><path d="M8 26v68M2 34l6-8 6 8M2 86l6 8 6-8" fill="none" stroke="${RED}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M98 60h18" stroke="${K}" stroke-width="4" stroke-linecap="round" stroke-dasharray="4 5"/>`), // P2-46
  heic: sv(`<rect x="10" y="12" width="56" height="74" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/><circle cx="28" cy="34" r="6" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M16 66l14-14 10 8 10-10 12 16z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><text x="38" y="80" font-size="12" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">HEIC</text><path d="M62 96h14" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M72 88l9 8-9 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><rect x="74" y="44" width="38" height="44" rx="6" fill="${RED}" stroke="${K}" stroke-width="4"/><text x="93" y="71" font-size="13" font-weight="800" text-anchor="middle" fill="${W}" font-family="sans-serif">JPG</text>`), // P2-47
  qr: sv(`<rect x="10" y="10" width="100" height="100" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/>${[[20, 20], [74, 20], [20, 74]].map(([x, y]) => `<rect x="${x}" y="${y}" width="26" height="26" rx="3" fill="none" stroke="${K}" stroke-width="5"/><rect x="${x + 8}" y="${y + 8}" width="10" height="10" fill="${K}"/>`).join("")}<path d="M54 20h10v10H54zM54 40h10v10H54zM20 54h10v10H20zM40 54h10v10H40zM64 54h10v10H64zM84 54h16v10H84zM74 74h10v10H74zM90 74h10v10H90zM74 90h10v10H74zM54 84h10v16H54z" fill="${K}"/><rect x="48" y="48" width="24" height="24" rx="5" fill="${RED}" stroke="${K}" stroke-width="3"/><path d="M90 90h10v10H90z" fill="${GRN}"/>`), // P2-48
  salary: sv(`<rect x="12" y="30" width="96" height="60" rx="8" fill="${GRN}" stroke="${K}" stroke-width="4"/><circle cx="60" cy="60" r="17" fill="${W}" stroke="${K}" stroke-width="4"/><text x="60" y="67" font-size="20" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">₩</text><path d="M24 44h10M86 76h10" stroke="${K}" stroke-width="4" stroke-linecap="round"/>`), // P2-45
  severance: sv(`<rect x="22" y="36" width="76" height="62" rx="8" fill="${YEL}" stroke="${K}" stroke-width="4"/><path d="M44 36v-8a6 6 0 0 1 6-6h20a6 6 0 0 1 6 6v8" fill="none" stroke="${K}" stroke-width="4"/><path d="M22 60h76" stroke="${K}" stroke-width="4"/><rect x="52" y="54" width="16" height="12" rx="3" fill="${W}" stroke="${K}" stroke-width="3"/>`), // P2-45
  unemp: sv(`<path d="M60 16a36 36 0 0 1 36 36H24a36 36 0 0 1 36-36z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M60 52v40a8 8 0 0 1-16 0" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round"/><circle cx="88" cy="88" r="14" fill="${YEL}" stroke="${K}" stroke-width="4"/><text x="88" y="94" font-size="15" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">₩</text>`), // P2-45
  juhyu: sv(`<rect x="14" y="22" width="92" height="76" rx="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M14 40h92" stroke="${K}" stroke-width="4"/>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${20 + i * 12}" y="50" width="9" height="9" rx="2" fill="${i === 6 ? RED : i < 5 ? GRN : "#d6d6d6"}"/>`).join("")}<text x="60" y="88" font-size="18" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">+주휴</text>`), // P2-45
  stockquiz: sv(`<rect x="10" y="14" width="100" height="92" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M22 84 40 66l14 10 22-30 12 10" fill="none" stroke="${K}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="88" cy="56" r="7" fill="${YEL}" stroke="${K}" stroke-width="4"/><path d="M90 36c0-6 4-9 8-9s8 3 8 8c0 6-8 6-8 12" fill="none" stroke="${RED}" stroke-width="5" stroke-linecap="round"/>`), // P2-50
  dca: sv(`<path d="M10 104h100" stroke="${K}" stroke-width="4" stroke-linecap="round"/>${[[16, 1], [42, 2], [68, 3], [94, 4]].map(([x, h]) => Array.from({ length: h }, (_, k) => `<rect x="${x - 12}" y="${92 - k * 13}" width="24" height="11" rx="5" fill="${YEL}" stroke="${K}" stroke-width="3"/>`).join("")).join("")}<path d="M12 62 40 48l26 6 40-38" fill="none" stroke="#2346d8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M90 14h17v17" fill="none" stroke="#2346d8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`), // P2-52 적립식 백테스트(매달 쌓이는 동전 + 자산 곡선)
  avgdown: sv(`<path d="M60 10C60 10 26 48 26 72a34 34 0 0 0 68 0C94 48 60 10 60 10z" fill="#2346d8" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M40 62h40" stroke="${W}" stroke-width="5" stroke-dasharray="7 5" stroke-linecap="round"/><path d="M40 88h40" stroke="${YEL}" stroke-width="6" stroke-linecap="round"/><path d="M60 66v14m-7-7 7 7 7-7" fill="none" stroke="${W}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`), // P2-51 물타기(물방울 + 평단 내려감)
  compound: sv(`<path d="M12 104h96" stroke="${K}" stroke-width="4" stroke-linecap="round"/>${[[22, 14], [44, 24], [66, 40], [88, 64]].map(([x, h]) => `<rect x="${x - 9}" y="${100 - h}" width="18" height="${h}" rx="4" fill="${YEL}" stroke="${K}" stroke-width="3"/>`).join("")}<path d="M14 72C40 70 64 58 100 18" fill="none" stroke="#2346d8" stroke-width="6" stroke-linecap="round"/><path d="M84 16h17v17" fill="none" stroke="#2346d8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="30" cy="34" r="14" fill="${W}" stroke="${K}" stroke-width="4"/><text x="30" y="40" font-size="16" font-weight="900" text-anchor="middle" fill="${K}" font-family="sans-serif">%</text>`), // P2-55 복리·배당(점점 커지는 막대 + 위로 휘는 곡선 + %)
  possize: sv(`<rect x="10" y="10" width="100" height="100" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/><rect x="22" y="22" width="62" height="34" fill="${GRN}" stroke="${K}" stroke-width="3"/><rect x="22" y="56" width="62" height="24" fill="${RED}" stroke="${K}" stroke-width="3"/><path d="M16 22h72M16 80h72" stroke="${K}" stroke-width="3" stroke-dasharray="6 5"/><path d="M14 56h80" stroke="${K}" stroke-width="6" stroke-linecap="round"/><circle cx="96" cy="56" r="8" fill="${YEL}" stroke="${K}" stroke-width="3"/><text x="53" y="99" font-size="15" font-weight="900" text-anchor="middle" fill="${K}" font-family="sans-serif">1:3</text>`), // P2-56 손절·익절(진입선 + 위 이익 구간·아래 손실 구간 + 손익비)
  rsibt: sv(`<rect x="8" y="10" width="104" height="100" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M8 78h104" stroke="${K}" stroke-width="3"/><rect x="12" y="84" width="96" height="16" fill="${YEL}" opacity=".55"/><path d="M14 86h92M14 100h92" stroke="${K}" stroke-width="2" stroke-dasharray="4 4"/><path d="M16 46 32 58 46 36 62 60 78 30 94 44 104 26" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M62 64l-8 11h16z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><path d="M78 26l-8-11h16z" fill="${RED}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><path d="M16 96 34 88 50 102 66 86 84 98 104 90" fill="none" stroke="${K}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`), // P2-54 RSI 매매 백테스트(가격선 + 매수▲·매도▼ + RSI 30·70 띠)
  linebreak: sv(`${doc(10, 12, 62, 84, W)}<path d="M22 34h36M22 48h36M22 62h24M22 76h30" stroke="${K}" stroke-width="4" stroke-linecap="round"/><rect x="54" y="58" width="56" height="46" rx="9" fill="${GRN}" stroke="${K}" stroke-width="4"/><path d="M98 68v14H70" fill="none" stroke="${W}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M77 74l-8 8 8 8" fill="none" stroke="${W}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M62 98l42-36" stroke="${RED}" stroke-width="6" stroke-linecap="round"/>`), // P2-57 줄바꿈(↵)에 빨간 빗금
  readtime: sv(`${doc(10, 12, 58, 78, W)}<path d="M22 34h32M22 48h32M22 62h20" stroke="${K}" stroke-width="4" stroke-linecap="round"/><circle cx="80" cy="78" r="30" fill="${YEL}" stroke="${K}" stroke-width="4"/><path d="M80 60v18l12 8" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M74 42h12" stroke="${K}" stroke-width="5" stroke-linecap="round"/>`), // P2-57 글 + 시계
  instafont: sv(`<rect x="10" y="16" width="100" height="88" rx="12" fill="${W}" stroke="${K}" stroke-width="4"/><text x="58" y="78" font-size="52" font-weight="800" font-style="italic" text-anchor="middle" fill="${K}" font-family="Georgia,serif">Aa</text><path d="M24 92h68" stroke="${RED}" stroke-width="5" stroke-linecap="round"/><circle cx="96" cy="30" r="10" fill="${YEL}" stroke="${K}" stroke-width="3"/>`), // P2-68 인스타 폰트 변환기(글자 Aa + 밑줄, 그림)
  emoji: sv(`<circle cx="50" cy="56" r="38" fill="${YEL}" stroke="${K}" stroke-width="4"/><circle cx="37" cy="48" r="5" fill="${K}"/><circle cx="63" cy="48" r="5" fill="${K}"/><path d="M33 66c8 12 26 12 34 0" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round"/><path d="M92 62l6 13 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/>`), // P2-57 웃는 얼굴 + 별(그림, 이모지 글꼴 아님)
  ostax: sv(`<path d="M24 10h72v92l-12-8-12 8-12-8-12 8-12-8-12 8z" fill="${W}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><circle cx="60" cy="38" r="17" fill="${YEL}" stroke="${K}" stroke-width="4"/><text x="60" y="45.5" font-size="21" font-weight="800" text-anchor="middle" fill="${K}" font-family="sans-serif">$</text><text x="60" y="80" font-size="21" font-weight="900" text-anchor="middle" fill="${RED}" font-family="sans-serif">22%</text>`), // P2-53 해외주식 양도세(영수증 + 달러 + 22%)
  splitprint: sv(`<rect x="12" y="12" width="96" height="96" rx="6" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M12 82 40 52l20 18 16-14 32 26v20a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6z" fill="${GRN}" stroke="${K}" stroke-width="3" stroke-linejoin="round"/><circle cx="82" cy="36" r="10" fill="${YEL}" stroke="${K}" stroke-width="3"/><path d="M60 6v108M6 60h108" stroke="${RED}" stroke-width="5" stroke-dasharray="8 6" stroke-linecap="round"/>`), // P2-73 큰 그림을 4장으로 나누는 점선
  aptmap: sv(`<rect x="10" y="12" width="100" height="96" rx="10" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M10 70 40 52l26 14 44-26" fill="none" stroke="#2346d8" stroke-width="8" stroke-linejoin="round"/><circle cx="66" cy="66" r="8" fill="${W}" stroke="${K}" stroke-width="4"/><path d="M36 22h22v24H36z" fill="${YEL}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M41 29h4M49 29h4M41 37h4M49 37h4" stroke="${K}" stroke-width="3"/><path d="M84 96c0 0-14-16-14-26a14 14 0 0 1 28 0c0 10-14 26-14 26z" fill="${RED}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><circle cx="84" cy="70" r="5" fill="${W}" stroke="${K}" stroke-width="3"/>`), // P2-63b 지도 + 역(노선·역 점) + 아파트 + 위치 핀
};
function doc(x, y, w, h, fill) {
  const f = Math.min(14, w / 3);
  return `<path d="M${x} ${y + 4}a4 4 0 0 1 4-4h${w - f - 4}l${f} ${f}v${h - f - 4}a4 4 0 0 1-4 4H${x + 4}a4 4 0 0 1-4-4z" fill="${fill}" stroke="${K}" stroke-width="4" stroke-linejoin="round"/><path d="M${x + w - f} ${y}v${f}h${f}" fill="none" stroke="${K}" stroke-width="3" stroke-linejoin="round"/>`;
}
// 로고: 코드로 그린 단순한 펭귄(둥근 사각 몸통 + 흰 배 + 점 눈 + 노란 부리). 실존 캐릭터·로고를 본뜨지 않음
const LOGO = (size = 34) => `<svg class="logo-mark" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="28" fill="#141414"/><path d="M32 20.5c-4-7-19-7-20.5 6C10 40 18.5 53 32 53s22-13 20.5-26.5C51 13.5 36 13.5 32 20.5z" fill="#fff"/><ellipse cx="23.5" cy="33" rx="3.2" ry="4" fill="#141414"/><ellipse cx="40.5" cy="33" rx="3.2" ry="4" fill="#141414"/><circle cx="24.6" cy="31.6" r="1.1" fill="#fff"/><circle cx="41.6" cy="31.6" r="1.1" fill="#fff"/><path d="M28.6 39.5h6.8l-3.4 4.4z" fill="#ffc21a" stroke="#141414" stroke-width="1.6" stroke-linejoin="round"/><circle cx="18" cy="41" r="2.8" fill="#e5372b" opacity=".4"/><circle cx="46" cy="41" r="2.8" fill="#e5372b" opacity=".4"/></svg>`;
const toolById = Object.fromEntries(TOOLS.map((x) => [x.id, x]));
// P2-49 TOOLS는 toolPage(해설 원고 guides) 틀을 쓰는 항목 묶음. cat이 CATS(story·arcade)면 오락실 게임, "fun"이면 「운세·재미」 툴. id는 그대로(즐겨찾기·랭킹·GA)
const GAMES = TOOLS.filter((x) => CATS[x.cat]);
const FUN_RANK = ["today", "tarot", "saju", "personality", "birthday", "namematch", "draw", "fortune2027"]; // P2-86 신년운세(묶음 안 순서는 이름순 byKoName) // P2-49 「운세·재미」 서랍 순서 // P2-58 tarot
const F27_PATH = (k) => `/fun/fortune-2027/${k}/`; // P2-86
const FUN_PATH = { today: "/fun/today/", tti: (k) => `/fun/tti/${k}/`, zodiac: (k) => `/fun/zodiac/${k}/`, type: (k) => `/fun/personality/${k.toLowerCase()}/` }; // P2-49 하위 페이지 주소 한 곳
// P2-49 옛 주소 → 새 주소(리디렉트 도우미가 사용). 옛 오락실 카테고리 3곳 + 툴 6개 + 하위 해설(띠 12·별자리 12·16유형 16)
const FUN_MOVED = [
  ["/me/", "/fun/"], ["/love/", "/fun/"], ["/luck/", "/fun/"],
  ["/me/birthday/", "/fun/birthday/"], ["/me/personality/", "/fun/personality/"], ["/love/name-match/", "/fun/name-match/"],
  ["/luck/today/", "/fun/today/"], ["/luck/saju/", "/fun/saju/"], ["/arcade/ladder/", "/fun/ladder/"],
  ...["rat", "ox", "tiger", "rabbit", "dragon", "snake", "horse", "goat", "monkey", "rooster", "dog", "pig"].map((k) => [`/me/tti/${k}/`, `/fun/tti/${k}/`]),
  ...["aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces"].map((k) => [`/me/zodiac/${k}/`, `/fun/zodiac/${k}/`]),
  ...["ISTJ", "ISFJ", "INFJ", "INTJ", "ISTP", "ISFP", "INFP", "INTP", "ESTP", "ESFP", "ENFP", "ENTP", "ESTJ", "ESFJ", "ENFJ", "ENTJ"].map((k) => [`/me/personality/${k.toLowerCase()}/`, `/fun/personality/${k.toLowerCase()}/`]),
];
const RECO = {
  birthday: ["today", "personality", "reaction"],
  personality: ["birthday", "namematch", "reaction"],
  namematch: ["birthday", "personality", "today"],
  today: ["tarot", "life", "birthday"], // P2-58 띠별 운세 → 타로
  reaction: ["mines", "stack", "life"], // P2-60 지뢰찾기 먼저
  stack: ["mines", "reaction", "life"], // P2-60
  mines: ["stack", "reaction", "hell"], // P2-60
  rpg: ["life", "stack", "reaction"],
  life: ["today", "reaction", "personality"],
  draw: ["reaction", "stack", "today"], // P2-44
  tarot: ["today", "saju", "personality"], // P2-58 타로 → 띠별 운세·사주
  fortune2027: ["today", "saju", "tarot"], // P2-86
};
const TTI_KEYS = ["rat", "ox", "tiger", "rabbit", "dragon", "snake", "horse", "goat", "monkey", "rooster", "dog", "pig"];
const TTI_EMOJI = Object.fromEntries(TTI_KEYS.map((k) => [k, tti[k].hanja])); // 이모지 대신 지지 한자
const ZODIAC_KEYS = ["aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces"];
const TYPE_KEYS = ["ISTJ", "ISFJ", "INFJ", "INTJ", "ISTP", "ISFP", "INFP", "INTP", "ESTP", "ESFP", "ENFP", "ENTP", "ESTJ", "ESFJ", "ENFJ", "ENTJ"];
const REACTION_KEYS = ["fastSteady", "fastVaried", "slowSteady", "slowVaried"];
const REACTION_SLUG = { fastSteady: "fast-steady", fastVaried: "fast-varied", slowSteady: "slow-steady", slowVaried: "slow-varied" };
const LIFE_KEYS = ["adventure", "love", "stable", "fun", "drift"];
const LIFE_SLUG = { adventure: "adventurer", love: "warm-heart", stable: "steady-tree", fun: "mood-maker", drift: "drifter" };

// ---------- 펭귄 툴즈: 실용 툴 카테고리·목록 ----------
// 기존 콘텐츠(CATS: me·love·luck·story·arcade)는 주소를 그대로 두고 「펭귄 오락실」(/play/)로 묶습니다.
const PLAY = { name: "펭귄 오락실", tagline: "RPG·생존 게임·순발력 게임, 잠깐 쉬어 가는 한 판", path: "/play/", desc: "잠깐 쉬어 갈 때 하는 게임을 모았어요. 한 판이 짧은 반응속도 게임부터 약 1시간짜리 펭귄 RPG까지 있어요." }; // P2-49 게임만
const UCATS = {
  pdf: { name: "서류 작업", h1: "서류 작업", seo: "서류 작업 툴 — PDF 합치기·나누기, JPG PDF 변환, HWP·DOCX 문서 열기, 분할 인쇄", desc: "지원서나 증빙 서류를 PDF 한 파일로 합치거나, 필요한 쪽만 떼어 낼 때 쓰는 툴이에요. HWP·DOCX 문서를 프로그램 없이 열어 PDF로 저장할 수도 있어요. 큰 도면은 A4 여러 장에 나눠 인쇄하면 되고요." }, // P2-64 desc, P2-64d HWP // P2-78 상황별 묶음 ① 「서류 낼 때」(주소 /pdf/ 그대로, 분할 인쇄 합류) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
  image: { name: "이미지 작업", h1: "이미지 작업", seo: "이미지 작업 툴 — 이미지 용량 줄이기, HEIC JPG 변환, 배경 지우기, 사진 이어붙이기, QR코드", desc: "업로드 용량 제한에 걸린 사진을 줄이거나, 아이폰 HEIC 사진을 JPG로 바꿀 때 쓰는 툴이에요. 증명사진 배경 지우기, 캡처 이어 붙이기, QR코드 만들기도 여기 있어요." }, // P2-46 desc, P2-47 HEIC, P2-48 QR // P2-78 묶음 ② 「사진 올릴 때」(주소 /image/ 그대로) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
  text: { name: "글쓰기", h1: "글쓰기", seo: "글쓰기 툴 — 글자수 세기, 줄바꿈 제거, 읽기·발표 시간, 이모지·특수문자, 인스타 폰트", desc: "보고서나 자기소개서 글자수를 셀 때 쓰는 툴이에요. PDF에서 복사해 줄바꿈이 엉망인 글을 정리하거나, 발표 원고가 몇 분짜리인지 잴 수도 있어요. 입력한 글은 브라우저 안에서만 계산해요." }, // P2-57 desc // P2-78 묶음 ③ 「글 쓸 때」(주소 /text/ 그대로) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
  calc: { name: "계산기", h1: "계산기", seo: "월급·퇴사 계산기 — 연봉 실수령액, 주휴수당, 퇴직금, 실업급여 계산기", desc: "월급이 실제로 얼마 들어오는지, 그만두면 퇴직금과 실업급여가 얼마인지 계산해요. 파트타임이면 주휴수당도 넣어 볼 수 있어요. 결과는 기준일의 공개 요율로 낸 참고용 추정치예요." }, // P2-45 desc // P2-78 묶음 ④ 「월급·퇴사 계산」(주소 /calc/ 그대로, 기준일·참고용) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
  time: { name: "날짜·시간", h1: "날짜·시간", seo: "날짜·시간 툴 — 디데이 계산기, 만 나이 계산기, 타이머, 스톱워치", desc: "마감까지 며칠 남았는지, 공고 기준일에 만 몇 살인지 바로 세 줘요. 회의나 발표 때 쓰는 타이머와 스톱워치도 있어요." }, // P2-78 묶음 ⑤ 「날짜·시간」(주소 /time/ 그대로, 디데이·만 나이 합류. 추가 G로 평수·아파트 지도는 내 집 마련으로) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
  fun: { name: "운세·재미", seo: "운세·재미 — 무료 타로·무료 사주·띠별 운세·성격 테스트·사다리타기", desc: "띠별 운세·타로·사주와 16유형 성격 테스트, 내기를 정하는 사다리타기를 모았어요. 띠별 운세는 매일 자정에 바뀌고, 사주와 타로는 무료예요." }, // P2-49 옛 오락실 운세·테스트·사다리 // P2-58 타로
  invest: { name: "투자", seo: "투자 툴 — 포지션·물타기·복리 계산기, 해외주식 양도세, RSI·적립식 백테스트" /* P2-86 100자 → 60자 안쪽 */, desc: "주식 투자에서 자주 하는 계산을 모았어요. 손절가를 정하면 몇 주까지 사도 되는지, 물타기하면 평단이 얼마가 되는지 바로 나와요. 월 배당 100만 원을 받으려면 얼마가 필요한지도 계산해요. SOXL·TQQQ·KORU를 매달 샀다면, RSI 30에 사고 70에 팔았다면 어땠을지는 실제 과거 가격으로 돌려 볼 수 있어요. 투자 권유가 아니에요." }, // P2-50 새 툴 카테고리(앞으로 주식투자 툴을 여기에 모음) // P2-51 seo·desc에 물타기 계산기 // P2-52 적립식 백테스트 // P2-53 해외주식 양도세 // P2-54 RSI 백테스트 // P2-55 복리·배당 계산기 // P2-56 손절·익절·포지션 계산기
  house: { name: "부동산", h1: "부동산", seo: "부동산 툴 — 평수 계산기(㎡↔평), 역세권 아파트 지도 20평대 실거래 가격대별", desc: "국토교통부 실거래가로 역세권 20평대(전용 40~60㎡) 아파트를 가격대별로 지도에서 보는 툴이에요. 첫 집을 알아볼 때 어느 동네가 얼마쯤인지 감 잡는 용도로 쓰세요. ㎡를 평으로 바꾸는 평수 계산기도 있어요. 투자 권유가 아니에요." }, // P2-63b 새 서랍(홈에서는 툴 서랍 맨 뒤, 오락실 앞) // P2-78 추가 G 묶음 ⑥ 「내 집 마련」(주소 /house/ 그대로, 평수 계산기·아파트 지도) // P2-84 대표님: 묶음 이름 변경(주소 그대로)
};
// P2-77 메뉴: 본 사이트는 툴 분류만(+ 가이드), 오락실은 게임·운세·투자만
const MAIN_CATS = Object.keys(UCATS).filter((k) => !isPlayPath(`/${k}/`) && !UCATS[k].sub); // P2-78 상황별 5묶음 pdf·image·text·calc·time (house는 time 안의 주제 쪽)
const PLAY_CATS = Object.keys(UCATS).filter((k) => isPlayPath(`/${k}/`)); // fun·invest
const NAV = [...MAIN_CATS.map((k) => [UCATS[k].name, `/${k}/`]), ["가이드", "/guide/"]];
const PLAY_NAV = [["게임", PLAY.path], ...PLAY_CATS.map((k) => [UCATS[k].name, `/${k}/`])];
const PLAY_HOME = SPLIT ? "/" : PLAY.path; // 오락실 첫 화면(분리 전에는 /play/)
const TOOLS_HOME = SPLIT ? cfg.siteUrl + "/" : "/"; // 오락실에서 펭귄 툴즈로
const GO_PLAY = SPLIT ? "/go-play/" : PLAY.path; // 본 사이트 → 오락실 바로가기(분리 후에는 기기 기록을 옮겨 주는 이동 쪽을 거침)
// P2-77b 대표님 지시 「오락실 버튼이 눈에 안 띔」: 본 사이트에서 오락실로 가는 길은 ① 머리글 알약 1개(모든 쪽) ② 홈 운세 카드 줄 1개(P2-84부터 히어로 검색창 위), 이 두 곳만.
// 개별 게임 목록·추천은 본 사이트에 다시 넣지 않음(툴 위주 주제성). 빌드 점검이 이 두 곳 밖의 오락 링크를 경고로 잡음
// P2-83 알약 아이콘: 이모지 대신 선 아이콘(SVG, 선 2px, currentColor). ↗도 같은 굵기 SVG
const LINE_SVG = (d, cls, size) => `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`.replace(/<path /g, '<path vector-effect="non-scaling-stroke" ').replace(/<rect /g, '<rect vector-effect="non-scaling-stroke" ');
const ICO_PAD = LINE_SVG('<path d="M7 8h10a4.5 4.5 0 0 1 4.5 4.5v1.2a3 3 0 0 1-5.3 1.9L14.6 14H9.4l-1.6 1.6a3 3 0 0 1-5.3-1.9v-1.2A4.5 4.5 0 0 1 7 8z"/><path d="M7.5 10.5v3M6 12h3"/><path d="M15.5 11.5h.01M17.5 13h.01"/>', "np-svg", 18); // 게임패드
const ICO_BOX = LINE_SVG('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5h18"/>', "np-svg", 18); // 툴 상자
const ICO_OUT = LINE_SVG('<path d="M8 16L16 8M9.5 8H16v6.5"/>', "np-out", 14); // ↗
const NAV_PLAY = `<a class="nav-play" href="${u(GO_PLAY)}" data-play-link="nav">${ICO_PAD}<span class="np-t"><span class="np-full">펭귄 </span>오락실</span>${ICO_OUT}<span class="sr"> (게임·운세 사이트로 이동)</span></a>`;
const NAV_TOOLS = `<a class="nav-play nav-tools" href="${TOOLS_HOME}" data-tools-link="nav">${ICO_BOX}<span class="np-t"><span class="np-full">펭귄 </span>툴즈</span>${ICO_OUT}<span class="sr"> (PDF·사진·계산 툴 사이트로 이동)</span></a>`; // P2-78 추가 I
const PLAY_BANNER_ICONS = ["today", "saju", "tarot"]; // P2-78 추가 F(대표님): 운세 전용 배너 — 오늘의 띠별 운세·무료 사주팔자·무료 타로 3개만(각각 play 쪽 링크). 게임·투자는 배너에서 뺌
// P2-84 대표님 제안·COO 승인(12/5): 하단 운세 띠(제목·설명·「오늘 운세 보기」 버튼·상자) 삭제 → 카드 3장(그림 + 짧은 이름)만 히어로 오른쪽 검색창 위로.
// 오락실 링크는 같은 주소·data-play-link="banner"·sr 「(펭귄 오락실로 이동)」 그대로. 홈의 오락실 링크 예외 자리는 머리글 알약 + 이 카드 줄(링크 3개)
const PLAY_BANNER = () => `<ul class="luck3" aria-label="바로 가기" data-play-link="banner">${PLAY_BANNER_ICONS.map((id) => { const x = toolById[id]; return `<li><a href="${u(x.path)}"><span class="l3-art" aria-hidden="true">${ART[id]}</span><b>${esc(x.title)}</b><span class="sr"> (${esc(cfg.playName)}로 이동)</span></a></li>`; }).join("")}<li><a href="${FAMILY.url}" target="_blank" rel="noopener"><span class="l3-art" aria-hidden="true">${ART.family}</span><b>${esc(FAMILY.name)}</b><span class="sr"> (새 창, 익명 브레인스토밍 사이트)</span></a></li></ul>`; // 12/5 대표님: 맨 오른쪽에 랜덤7942
// seo: <title> 앞부분(검색어 그대로) / also: 다른 카테고리 페이지에도 함께 노출 / beta: 베타 표시 / kw: 홈 검색용 동의어
const UTILS = [
  { id: "pdfmerge", cat: "pdf", path: "/pdf/merge/", title: "PDF 합치기", seo: "PDF 합치기 — 무료", h1: "PDF 합치기 — 여러 PDF를 순서대로 한 파일로", desc: "PDF 여러 개를 원하는 순서로 한 파일에 합쳐요. 파일당 50MB, 30개까지 넣을 수 있고 저장하기 전에 쪽 순서를 미리 봐요. 파일은 서버로 전송하지 않고 브라우저 안에서 처리합니다.", hook: "PDF 여러 개를 순서 정해서 한 파일로.", meta: "PDF 30개까지", kw: "pdf 병합 합치기 묶기 merge 하나로" },
  { id: "pdfsplit", cat: "pdf", path: "/pdf/split/", title: "PDF 나누기", seo: "PDF 나누기 — 무료, 페이지 추출", h1: "PDF 나누기 — 페이지 추출, 한 쪽씩 나누기", desc: "PDF에서 원하는 페이지만 뽑거나 한 쪽씩 나눠 zip으로 받아요. 「1-3, 5, 8-10」처럼 범위를 적으면 그 쪽만 새 PDF가 돼요. 파일은 서버로 전송하지 않고 브라우저 안에서 처리합니다.", hook: "필요한 쪽만 뽑거나 한 쪽씩 쪼개기.", meta: "범위 추출 · zip", kw: "pdf 분할 자르기 추출 페이지 split 쪼개기" },
  { id: "img2pdf", cat: "pdf", path: "/pdf/image-to-pdf/", title: "JPG PDF 변환", seo: "JPG PDF 변환 — 무료, 이미지 여러 장을 PDF로", h1: "JPG PDF 변환 — 이미지 여러 장을 PDF 한 파일로", desc: "JPG·PNG 이미지 여러 장을 순서대로 PDF 한 파일로 만들어요. A4 또는 원본 크기를 고를 수 있고, 옆으로 누운 휴대폰 사진은 바로 세워 넣어요. 파일은 서버로 전송하지 않습니다.", hook: "사진·스캔 이미지 여러 장을 PDF 하나로.", meta: "JPG·PNG · A4", kw: "이미지 pdf 사진 png jpeg 변환 스캔 영수증" },
  { id: "docx2pdf", cat: "pdf", beta: true, path: "/docx-to-pdf/", title: "워드 파일 뷰어·PDF 변환 (DOCX)", seo: "워드 파일 뷰어·PDF 변환 — DOCX 열어 보기와 PDF 저장, 워드 없이 무료", h1: "워드 파일 뷰어·PDF 변환 — DOCX 문서를 열어 보고 PDF로 저장", desc: "워드 프로그램이 없어도 DOCX 문서를 브라우저에서 열어 볼 수 있어요. A4 인쇄 모양으로 맞춰 두니, 인쇄 창에서 「PDF로 저장」을 고르면 글자가 선택되는 PDF가 나와요. 표와 그림, 목록 번호도 보여요. 파일은 서버로 전송하지 않습니다.", hook: "DOCX를 열어 보고 PDF로 저장. 표·그림·목록까지.", meta: "DOCX 보기·PDF · 베타", kw: "워드 pdf 변환 docx pdf 변환 word pdf 변환 워드 파일 pdf 워드 뷰어 docx 뷰어 docx 열기 워드 열기 word to pdf docx to pdf docs to pdf 문서 pdf 변환 ms워드" }, // P2-65 (P2-64d 이름: 뷰어·PDF 변환)
  { id: "hwpview", cat: "pdf", beta: true, path: "/hwp-viewer/", title: "한글 파일 뷰어·PDF 변환 (HWP·HWPX)", seo: "한글 파일 뷰어·HWP PDF 변환 — HWP·HWPX 열기와 PDF 저장, 무료·설치 없이", h1: "한글 파일 뷰어·PDF 변환 — HWP·HWPX 문서를 열어 보고 PDF로 저장", desc: "한글 프로그램이 없는 컴퓨터에서도 HWP·HWPX 문서를 브라우저로 열어 볼 수 있어요. 표와 그림까지 A4 쪽으로 보여 주고, 인쇄 창에서 「PDF로 저장」을 고르면 글자가 선택되는 PDF로 바뀌어요(HWP PDF 변환). 파일은 서버로 전송하지 않습니다.", hook: "HWP·HWPX를 설치 없이 열어 보고 PDF로 저장.", meta: "HWP·HWPX 보기·PDF · 베타", kw: "한글 파일 뷰어 한글 뷰어 hwp 뷰어 hwpx 뷰어 hwp 열기 hwpx 열기 한글 문서 열기 hwp pdf 변환 hwpx pdf 변환 한글 pdf 변환 한글 파일 pdf 한글 문서 pdf hwp to pdf hwpx to pdf 한컴 한컴오피스 아래아한글 hwp hwpx viewer 한글파일 보기 한컴 pdf 아래아한글 pdf 저장" }, // P2-64, P2-64d HWP 지원 + 「한글 PDF 변환」(/hwp-to-pdf/) 통합
  { id: "imgcompress", cat: "image", path: "/image/compress/", title: "이미지 용량 줄이기", seo: "이미지 용량 줄이기 — 무료, 사진 압축", h1: "이미지 용량 줄이기 — 품질과 크기를 골라 사진 압축", desc: "JPG·PNG·WEBP 사진의 품질과 최대 너비를 조절해 용량을 줄여요. 여러 장을 한 번에 줄이고, 장마다 얼마나 줄었는지도 바로 보여요. 파일은 서버로 전송하지 않습니다.", hook: "품질·너비 조절해서 사진 용량 줄이기.", meta: "JPG·WEBP 저장", kw: "사진 압축 용량 줄이기 리사이즈 크기 jpg png webp 이미지 압축" },
  { id: "charcount", cat: "text", path: "/text/char-count/", title: "글자수 세기", seo: "글자수 세기 — 무료, 공백 포함·제외·바이트", h1: "글자수 세기 — 공백 포함·제외, 바이트까지", desc: "자기소개서나 보고서 글자수를 공백 포함·제외로 바로 세요. 바이트(UTF-8·한글 2바이트)와 줄·단락 수도 같이 나와요. 입력한 글은 저장하지 않습니다.", hook: "자소서 글자수, 공백 포함·제외와 바이트까지.", meta: "실시간 계산", kw: "글자 수 글자수 자소서 자기소개서 바이트 공백 단어 세기 카운터" },
  { id: "dday", cat: "time", path: "/calc/d-day/", title: "디데이 계산기", seo: "디데이 계산기 (D-day 계산) — 무료", h1: "디데이 계산기 — 마감·입사일까지 D-day, 날짜 사이 일수", desc: "프로젝트 마감이나 계약 만료일까지 남은 날(D-day)을 세요. 두 날짜 사이 일수도 나오고, 입사 100일·1주년이 언제인지도 같이 보여 줘요.", hook: "마감·계약 만료·입사일까지 며칠? 100일·1주년도.", meta: "날짜 두 개", kw: "d-day 디데이 날짜 계산 기념일 100일 1000일 며칠 남았는지 일수" },
  { id: "age", cat: "time", path: "/calc/age/", title: "만 나이 계산기", seo: "만 나이 계산기 — 무료, 연 나이·세는 나이까지", h1: "만 나이 계산기 — 만 나이, 연 나이, 다음 생일까지", desc: "생년월일을 넣으면 오늘, 또는 채용 공고·입사 서류 기준일의 만 나이를 계산해요. 연 나이와 한국식 세는 나이, 다음 생일까지 남은 날도 같이 나와요. 2023년 만 나이 통일법도 아래에 설명해 뒀어요.", hook: "입사 서류·공고 기준일의 만 나이·연 나이·세는 나이.", meta: "생년월일", kw: "만나이 만 나이 나이 계산 연나이 세는나이 한국나이 생일 몇살 통일법" },
  { id: "pyeong", cat: "house", path: "/calc/pyeong/", title: "평수 계산기", seo: "평수 계산기 — 무료, ㎡ 평 변환", h1: "평수 계산기 — 제곱미터(㎡) ↔ 평 변환", desc: "제곱미터(㎡)와 평을 양쪽으로 바꿔요. 59㎡·84㎡처럼 자주 찾는 면적은 표로 바로 볼 수 있고, 전용면적과 공급면적이 어떻게 다른지도 적어 뒀어요.", hook: "㎡를 평으로, 평을 ㎡로. 84㎡는 몇 평?", meta: "1평 = 3.3058㎡", kw: "평수 평 제곱미터 m2 ㎡ 면적 변환 아파트 전용면적 공급면적 평형" },
  { id: "pdf2img", cat: "pdf", path: "/pdf/pdf-to-jpg/", title: "PDF JPG 변환", seo: "PDF JPG 변환 — 무료, PDF를 이미지로", h1: "PDF JPG 변환 — PDF 페이지를 JPG·PNG 이미지로", desc: "PDF 페이지를 JPG나 PNG 이미지로 바꿔요. 해상도를 고를 수 있고, 여러 쪽이면 zip 하나로 받으면 돼요. 파일은 서버로 전송하지 않습니다.", hook: "PDF 한 쪽씩 JPG·PNG 이미지로.", meta: "JPG·PNG · zip", kw: "pdf jpg 변환 pdf 이미지 png 그림 사진 페이지 캡처 pdf를 jpg로" },
  { id: "timer", cat: "time", path: "/time/timer/", title: "타이머", seo: "온라인 타이머 — 무료, 알람 소리·전체 화면", h1: "온라인 타이머 — 시간이 되면 소리로 알려 줘요", desc: "시·분·초를 직접 넣거나 1·3·5·10·15·30·60분 버튼으로 맞춰 시작하는 온라인 타이머예요. 끝나면 알림음과 화면 깜빡임으로 알려 주고, 탭 제목에 남은 시간을 보여 줘요.", hook: "회의 30분, 발표 5분. 끝나면 소리로 알려 줘요.", meta: "알림음 · 전체 화면", kw: "타이머 알람 카운트다운 초시계 뽀모도로 라면 3분 15분 30분 1시간 공부 시간 재기 인터벌" },
  { id: "stopwatch", cat: "time", path: "/time/stopwatch/", title: "스톱워치", seo: "온라인 스톱워치 — 무료, 랩 기록·1/100초", h1: "온라인 스톱워치 — 랩 기록과 1/100초 표시", desc: "1/100초까지 재는 온라인 스톱워치예요. 랩마다 구간·누적 시간이 남고, 가장 빠른 구간과 느린 구간에 표시가 붙어요. Space·L·R 단축키로도 누를 수 있어요.", hook: "1/100초까지. 랩마다 구간·누적 기록.", meta: "랩 · 단축키", kw: "스톱워치 초시계 랩 타임 기록 시간 측정 달리기 1/100초" },
  { id: "salary", cat: "calc", path: "/calc/salary/", title: "연봉 실수령액 계산기", seo: `연봉 실수령액 계산기 ${PAY.year} — 4대보험·소득세 공제 후 월급`, h1: `연봉 실수령액 계산기 ${PAY.year} — 세금 떼고 월급 얼마?`, desc: `연봉이나 월급을 넣으면 ${PAY.year}년 국민연금·건강보험·장기요양·고용보험 요율과 국세청 근로소득 간이세액표로 공제액과 월 실수령액을 계산해요. 부양가족·자녀 수와 비과세 식대도 반영해요.`, hook: "연봉 넣으면 4대보험·소득세 떼고 월급이 얼마인지.", meta: `${PAY.year} 요율 · 간이세액표`, kw: "연봉 실수령액 월급 실수령액 연봉 계산기 세후 월급 4대보험 계산 소득세 원천징수 간이세액표 연봉표 월급 계산 세금" }, // P2-45
  { id: "juhyu", cat: "calc", path: "/calc/weekly-holiday-pay/", title: "주휴수당 계산기", seo: `주휴수당 계산기 ${PAY.year} — 파트타임·단시간 근로 월급, 최저시급 ${PAY.minWage[PAY.year].toLocaleString("ko-KR")}원`, h1: `주휴수당 계산기 ${PAY.year} — 파트타임 주급·월급까지`, desc: `시급과 일주일 근무시간을 넣으면 주휴수당과 주급, 4.345주로 환산한 파트타임(단시간 근로) 월급을 계산해요. 주 15시간 미만 여부와 ${PAY.year}년 최저임금(시급 ${PAY.minWage[PAY.year].toLocaleString("ko-KR")}원)보다 낮은지도 알려 줘요.`, hook: "시급·주 근무시간으로 주휴수당과 파트타임 월급.", meta: `최저시급 ${PAY.minWage[PAY.year].toLocaleString("ko-KR")}원`, kw: "주휴수당 주휴수당 계산 알바 월급 알바비 계산 시급 계산 최저시급 최저임금 주급 월급 환산 시급 환산 아르바이트 단시간" }, // P2-45
  { id: "severance", cat: "calc", path: "/calc/severance/", title: "퇴직금 계산기", seo: "퇴직금 계산기 — 평균임금으로 예상 퇴직금(세전)", h1: "퇴직금 계산기 — 입사일·퇴사일·월급으로 예상 퇴직금", desc: "입사일, 마지막 근무일, 퇴직 전 3개월 임금과 상여금·연차수당을 넣으면 1일 평균임금과 법정 퇴직금(세전)을 계산해요. 재직 1년 미만이면 대상이 아니라고 알려 줘요.", hook: "입사일·퇴사일·월급으로 예상 퇴직금(세전).", meta: "평균임금 × 30일", kw: "퇴직금 퇴직금 계산 퇴직금 계산기 평균임금 퇴직금 계산법 퇴사 퇴직 1년 상여금 연차수당 퇴직급여" }, // P2-45
  { id: "unemp", cat: "calc", path: "/calc/unemployment/", title: "실업급여 계산기", seo: `실업급여 계산기 ${UNEMP_Y} — 구직급여 하루 금액·받는 기간`, h1: `실업급여 계산기 ${UNEMP_Y} — 하루 얼마, 며칠 받을까`, desc: `퇴직 전 평균임금, 나이, 고용보험 가입기간을 넣으면 ${UNEMP_Y}년 상한(하루 ${PAY.unemp.dayCap[UNEMP_Y].toLocaleString("ko-KR")}원)·하한을 적용한 구직급여 하루 금액과 소정급여일수, 총 예상 수급액을 계산해요.`, hook: "하루 얼마, 며칠 동안? 구직급여 예상액.", meta: `상한 ${PAY.unemp.dayCap[UNEMP_Y].toLocaleString("ko-KR")}원/일`, kw: "실업급여 실업급여 계산 실업급여 계산기 구직급여 실업급여 금액 실업급여 기간 실업급여 조건 소정급여일수 권고사직 계약만료 고용보험" }, // P2-45
  { id: "removebg", cat: "image", path: "/image/remove-bg/", title: "배경 지우기", seo: "배경 지우기 — 무료 누끼 따기", h1: "배경 지우기 — 무료 누끼 따기, 투명 PNG로 저장", desc: "사진을 넣으면 사람·물건·동물만 남기고 배경을 지워 투명 PNG나 흰 배경 사진으로 저장해요. 누른 대상만 남기고, 브러시로 다듬을 수 있어요. 사진은 서버로 전송하지 않습니다.", hook: "누끼 따기, 사진 배경을 투명하게.", meta: "투명 PNG · 흰 배경", kw: "배경 지우기 배경 제거 누끼 누끼따기 투명 png 배경 투명 remove bg 배경 삭제 흰 배경 상품 사진" }, // P2-26
  { id: "imgmerge", cat: "image", path: "/image/merge/", title: "사진 이어붙이기", seo: "사진 이어붙이기 — 사진 합치기·캡처 합치기·긴 캡처 만들기", h1: "사진 이어붙이기 — 여러 장을 세로·가로·격자로 한 장에", desc: "사진과 휴대폰 캡처 여러 장을 세로·가로·격자로 한 장에 이어 붙여요. 캡처의 상태바·주소창·하단 바를 자동으로 잘라 내고, 연속 캡처는 겹친 부분을 빼서 긴 캡처로 만들어요. 사진은 서버로 전송하지 않습니다.", hook: "캡처 여러 장을 한 장으로, 툴바는 자동으로 잘라요.", meta: "세로·가로·격자 · JPG·PNG", kw: "사진 합치기 사진 이어붙이기 사진 붙이기 이미지 합치기 이미지 붙이기 이미지 이어붙이기 캡처 합치기 캡처 이어붙이기 스크린샷 합치기 긴 캡처 스크롤 캡처 긴 스크린샷 사진 연결 콜라주 격자 사진 세로로 붙이기 가로로 붙이기" }, // P2-46
  { id: "heic", cat: "image", path: "/image/heic-to-jpg/", title: "HEIC JPG 변환", seo: "HEIC JPG 변환 — 아이폰 사진 JPG로, 여러 장 한꺼번에", h1: "HEIC JPG 변환 — 아이폰 사진을 여러 장 한꺼번에 JPG로", desc: "아이폰 HEIC·HEIF 사진을 여러 장 한꺼번에 JPG로 바꿔요. 화질과 크기를 고르고, 하나씩 또는 zip으로 받아요. 위치 정보(GPS)는 기본으로 지워요. 사진은 서버로 전송하지 않습니다.", hook: "아이폰 사진(HEIC)을 JPG로, 여러 장 한꺼번에.", meta: "HEIC·HEIF → JPG · zip", kw: "heic jpg 변환 heic jpg heic 변환 heic to jpg heic 파일 열기 heic 열기 heif 변환 heif jpg 아이폰 사진 jpg 아이폰 사진 변환 아이폰 사진 안 열림 아이폰 사진 윈도우 아이폰 사진 컴퓨터 heic 뷰어 사진 확장자 변환 jpg 변환 위치 정보 지우기 gps 삭제" }, // P2-47
  { id: "qr", cat: "image", path: "/image/qr-code/", title: "QR코드 생성기", seo: "QR코드 생성기 — 무료 QR코드 만들기, 와이파이·링크·명함 QR", h1: "QR코드 생성기 — 링크·와이파이·명함 QR코드 무료로 만들기", desc: "링크나 와이파이, 명함 연락처를 QR코드로 만들어요. 가운데에 로고를 넣을 수 있고, PNG·SVG로 저장해요. 와이파이 안내 카드는 A6로 바로 인쇄돼요. 입력한 내용은 서버로 보내지 않습니다.", hook: "링크·와이파이·명함을 QR코드로, 로고도 넣어요.", meta: "PNG·SVG · 와이파이 카드", kw: "qr코드 만들기 qr코드 생성기 qr 코드 만들기 qr 생성 qr 생성기 qr코드 생성 qr 만들기 큐알코드 만들기 큐알 코드 큐알 만들기 무료 qr 무료 qr코드 와이파이 qr 와이파이 qr코드 wifi qr 와이파이 비밀번호 qr 링크 qr url qr 주소 qr 명함 qr 연락처 qr vcard 문자 qr 로고 qr qr코드 로고 qr 색 qr svg qr png qr 인쇄 qr code generator" }, // P2-48
  { id: "splitprint", cat: "pdf", path: "/image/split-print/", title: "이미지 분할 인쇄", seo: "이미지 분할 인쇄 — 포스터 분할 인쇄, 큰 그림을 A4 여러 장으로 나눠 인쇄", h1: "이미지 분할 인쇄 — 큰 그림을 A4·A3 여러 장으로 나눠 포스터처럼", desc: "사진이나 그림 한 장을 A4·A3·B4·레터 용지 여러 장에 나눠 인쇄하도록 PDF로 만들어요. 장 수나 완성 크기(cm)만 정하면 되고, 풀칠할 겹침과 자르는 선도 넣을 수 있어요. 이미지는 서버로 전송하지 않습니다.", hook: "큰 그림을 A4 여러 장으로 나눠 포스터처럼.", meta: "A4·A3·B4·레터 · PDF", kw: "분할 인쇄 분할인쇄 포스터 인쇄 포스터 분할 이미지 분할 사진 분할 큰 그림 인쇄 A4 여러장 인쇄 a4 나눠서 인쇄 크게 인쇄 대형 인쇄 현수막 인쇄 타일 인쇄 poster print 이어 붙이기 인쇄 여백 없이 인쇄" }, // P2-73
  { id: "stockquiz", cat: "invest", path: "/invest/soxl-tqqq-koru/", title: "SOXL·TQQQ·KORU 주가 예측", seo: "SOXL·TQQQ·KORU 주가 예측 — 날짜 가린 실제 차트, 오를까 내릴까", h1: "SOXL·TQQQ·KORU 주가 예측 — 날짜를 가린 실제 차트로 오를까 내릴까", desc: "SOXL·TQQQ·KORU의 상장 이후 실제 일봉 종가에서 날짜를 가린 1개월·3개월·1년 차트가 나와요. 다음 거래일·일주일 뒤·한 달 뒤 종가가 오를지 맞히면 결과와 날짜를 공개해요. 10문제를 풀면 백테스팅 요약이 나와요. 교육·재미용이며 투자 권유가 아니에요.", hook: "날짜를 가린 실제 차트. 내일 종가는 오를까 내릴까?", meta: "10문제 · 3분", kw: "soxl tqqq koru 주가 예측 주식 차트 맞히기 레버리지 etf 3배 반도체 나스닥 한국 백테스팅 투자 연습 오를까 내릴까 미국 주식" }, // P2-50
  { id: "dca", cat: "invest", path: "/invest/dca-backtest/", title: "SOXL·TQQQ·KORU 적립식 백테스트", seo: "SOXL·TQQQ·KORU 적립식 백테스트 — 매달 사면 지금 얼마? 적립식 투자 계산", h1: "SOXL·TQQQ·KORU 적립식 백테스트 — 매달 샀다면 지금 얼마일까", desc: "SOXL·TQQQ·KORU를 시작 연월부터 매달 첫 거래일 종가에 같은 금액씩 샀다면 지금 얼마인지 실제 과거 가격으로 계산해요. 수익률과 최대 낙폭(MDD)이 나오고, 같은 돈을 처음에 한꺼번에 넣은 거치식과도 비교해요. 원·달러·3종목 비교. 투자 권유가 아니에요.", hook: "매달 30만 원씩 TQQQ를 샀다면 지금 얼마?", meta: "실제 가격 · 3종목 비교", kw: "적립식 백테스트 적립식 투자 계산 적립식 계산기 적립식 투자 수익률 tqqq 적립식 soxl 적립식 koru 적립식 레버리지 etf 적립 매달 사면 매달 투자 매월 적립 dca 정액 적립 분할 매수 백테스트 백테스팅 거치식 비교 mdd 최대 낙폭 연환산 수익률 미국 주식 3배 나스닥 반도체 한국" }, // P2-52
  { id: "avgdown", cat: "invest", path: "/invest/average-down/", title: "물타기 계산기", seo: "물타기 계산기 — 평단가 계산, 평균단가·추가매수 수량 역계산", h1: "물타기 계산기 — 주식 평단가 계산과 목표 평단 역계산", desc: "지금 평단과 보유 수량에 추가 매수 가격·수량을 여러 줄 넣으면 새 평단(평균단가), 총 수량, 총 투자금과 현재가 기준 수익률을 계산해요. 「평단을 얼마로 낮추려면 몇 주를 사야 하나」 역계산도 돼요. 원화·달러, 소수점 수량을 지원해요. 투자 권유가 아니에요.", hook: "추가 매수하면 평단이 얼마? 목표 평단까지 몇 주?", meta: "원화·달러 · 역계산", kw: "물타기 계산기 물타기 평단가 계산기 평단가 계산 평균단가 계산 평균 단가 평단 낮추기 평단 계산 추가매수 계산 추가 매수 주식 평단 주식 평균단가 불타기 분할매수 소수점 주식 미국 주식 국내 주식 목표 평단 역계산" }, // P2-51
  { id: "ostax", cat: "invest", path: "/invest/overseas-stock-tax/", title: "해외주식 양도소득세 계산기", seo: `해외주식 양도소득세 계산기 ${OST.defaultYear} — 미국주식 양도세, 250만원 공제·22% 계산`, h1: "해외주식 양도소득세 계산기 — 미국주식 양도세, 250만 원 공제 뒤 22%", desc: "해외주식을 판 종목별 매수·매도 금액(원, 또는 달러와 결제일 환율)을 넣으면 손익을 통산하고 기본공제 250만 원을 뺀 뒤 양도소득세 20%와 지방소득세 2%를 계산해요. 신고·납부 기한(다음 해 5월)도 알려 줘요. 참고용 추정치이고 투자 권유가 아니에요.", hook: "미국주식 팔았는데 세금 얼마? 250만 원 공제 뒤 22%", meta: "손익 통산 · 환율 반영", kw: "해외주식 양도세 해외주식 양도소득세 미국주식 세금 미국주식 양도세 미국 주식 양도세 계산기 양도소득세 계산 양도세 계산기 250만원 공제 기본공제 해외주식 세금 신고 해외주식 세금 계산 해외 주식 세금 22% 손익통산 손익 통산 환차익 환율 결제일 기준환율 5월 신고 홈택스 양도세 신고 절세 서학개미 나스닥 미장 해외 etf 세금 soxl tqqq 세금" }, // P2-53
  { id: "compound", cat: "invest", path: "/invest/compound-dividend/", title: "복리 계산기 · 배당 계산기", seo: "복리 계산기 · 배당 계산기 — 적립식 월복리·연복리, 월배당 100만원 필요 투자금, 배당세 15.4%", h1: "복리 계산기 · 배당 계산기 — 적립식 복리와 월 배당 역계산", desc: "초기 원금과 매달 적립금, 연 수익률, 기간을 넣으면 몇 년 뒤 자산이 얼마인지 월복리·연복리로 계산해요. 배당 탭에서는 연·월 배당(세전·세후 15.4%)을 계산하고, 월 배당 100만 원을 받으려면 얼마가 필요한지 거꾸로 구해요. 투자 권유가 아니에요.", hook: "매달 50만 원씩 20년 모으면? 월 배당 100만 원엔 얼마?", meta: "월복리·연복리 · 배당세 15.4%", kw: "복리 계산기 복리계산기 적립식 복리 적립식 복리 계산기 월복리 연복리 월복리 계산기 연복리 계산 복리 이자 계산 복리 수익률 복리의 마법 72의 법칙 미래 가치 fv 엑셀 fv 함수 적금 복리 투자 복리 매달 적립 매월 적립 원금 수익 물가 상승률 실질 가치 배당 계산기 배당금 계산기 배당금 계산 월배당 계산 월배당 계산기 배당 수익률 배당률 시가배당률 배당으로 월 100만원 월 100만원 배당 배당 생활 배당 투자 필요 투자금 배당세 배당소득세 15.4% 배당 세금 세후 배당 미국 배당 15% 배당 재투자 고배당 etf schd 금융소득 종합과세 2천만원" }, // P2-55
  { id: "rsibt", cat: "invest", path: "/invest/rsi-backtest/", title: "RSI 매매 백테스트", seo: "RSI 매매 백테스트 — SOXL·TQQQ·KORU RSI 30 매수·70 매도 수익률", h1: "RSI 매매 백테스트 (SOXL·TQQQ·KORU) — RSI 30에 사고 70에 팔았다면", desc: "SOXL·TQQQ·KORU를 RSI가 30 이하일 때 사고 70 이상일 때 팔았다면 수익률이 얼마였을지 실제 과거 가격으로 계산해요. RSI 기간(기본 14), 손절 %, 수수료를 바꿔 볼 수 있고, 그냥 들고 있었을 때와 비교해요. 투자 권유가 아니에요.", hook: "RSI 30에 사고 70에 팔았다면 TQQQ는?", meta: "실제 가격 · 일봉·주봉", kw: "rsi 백테스트 rsi 매매 rsi 30 매수 rsi 70 매도 rsi 전략 rsi 매매법 과매도 매수 과매수 매도 과매도 과매수 tqqq rsi soxl rsi koru rsi 보조지표 백테스트 기술적 지표 백테스팅 와일더 rsi 14 상대강도지수 손절 승률 mdd 최대 낙폭 레버리지 etf 미국 주식 3배 매매 전략 수익률" }, // P2-54
  { id: "possize", cat: "invest", path: "/invest/stop-loss-position-size/", title: "손절·익절·포지션 계산기", seo: "손절·익절·포지션 계산기 — 손절가 계산, 몇 주 사야 하나, 손익비(R:R)·포지션 사이즈", h1: "손절·익절·포지션 계산기 — 손절가와 감당할 손실로 몇 주 살지, 손익비까지", desc: "진입가와 손절가, 감당할 손실(계좌의 % 또는 금액)을 넣으면 몇 주를 사야 하는지(포지션 사이즈) 계산해요. 익절가를 넣으면 손익비(R:R)와 본전 승률도 나와요. 롱·숏, 원·달러(환율), 소수 주식, 수수료도 넣을 수 있어요. 투자 권유가 아니에요.", hook: "계좌 1%만 잃으려면 몇 주? 손익비는?", meta: "롱·숏 · R:R · 본전 승률", kw: "손절 계산기 손절가 계산기 손절가 계산 손절 몇 퍼센트 손절 기준 손절 라인 익절 계산 익절 계산기 익절가 목표가 계산 포지션 사이즈 계산기 포지션 사이즈 포지션 계산기 포지션 크기 몇 주 사야 몇 주 살까 매수 수량 계산 리스크 관리 위험 관리 자금 관리 1% 규칙 2% 규칙 손익비 손익비 계산 손익비 계산기 r:r rr 리스크 리워드 risk reward 본전 승률 손익분기 승률 기대값 롱 숏 공매도 레버리지 마진 소수 주식 미국 주식 수수료 트레이딩 단타 스윙" }, // P2-56
  { id: "linebreak", cat: "text", path: "/text/line-break-remover/", title: "줄바꿈 제거 · 공백 정리", seo: "줄바꿈 제거 · 공백 정리 — PDF 복사 줄바꿈 없애기, 엔터 제거, 공백 제거", h1: "줄바꿈 제거 · 공백 정리 — PDF에서 복사한 글의 깨진 줄바꿈까지", desc: "PDF에서 복사해 문장 중간마다 끊긴 줄을 이어 붙여요. 문단 구분은 그대로 살아요. 연속 공백이나 NBSP처럼 눈에 안 보이는 문자도 정리하고, 엔터를 다 지워 한 줄로 만들 수도 있어요. 입력한 글은 저장하지 않습니다.", hook: "PDF 복사 줄바꿈 복구, 엔터·공백 한 번에 정리.", meta: "전후 글자수 비교", kw: "줄바꿈 제거 줄바꿈 없애기 줄바꿈 삭제 줄 바꿈 엔터 제거 엔터 없애기 엔터 삭제 개행 제거 개행문자 줄넘김 한 줄로 만들기 한줄로 PDF 줄바꿈 PDF 복사 줄바꿈 PDF 붙여넣기 PDF 텍스트 정리 공백 제거 공백 없애기 띄어쓰기 제거 연속 공백 스페이스 제거 빈 줄 제거 빈줄 삭제 탭 제거 전각 공백 nbsp 제로폭 공백 보이지 않는 문자 특수 공백 하이픈 텍스트 정리 글 정리 문단 정리 line break remover remove line breaks whitespace" }, // P2-57
  { id: "readtime", cat: "text", path: "/text/reading-time/", title: "읽기 시간 계산기", seo: "읽기 시간 계산기 — 읽는 시간·발표 시간, 원고지 매수 계산", h1: "읽기 시간 계산기 — 읽는 시간, 발표 시간, 원고지 매수까지", desc: "글을 붙여 넣으면 읽는 데 몇 분, 발표하면 몇 분 걸릴지 바로 나와요. 200자 원고지 매수와 60자 넘는 긴 문장도 짚어 줘요. 기준 속도는 직접 바꿀 수 있어요. 입력한 글은 저장하지 않습니다.", hook: "발표 원고가 몇 분짜리인지, 원고지 몇 매인지.", meta: "읽기·발표 · 원고지 · 긴 문장", kw: "읽기 시간 읽는 시간 읽는데 걸리는 시간 독서 시간 리딩 타임 reading time 발표 시간 발표 시간 계산 말하기 시간 스피치 시간 대본 시간 원고 시간 1분 스피치 3분 스피치 5분 발표 몇 자 원고지 원고지 매수 원고지 계산 200자 원고지 원고지 몇 장 매수 계산 문장 수 문장 길이 평균 문장 길이 긴 문장 가독성 가독성 검사 키워드 빈도 단어 빈도 빈출 단어 키워드 분석 블로그 글 분석 글 분석 단어 수 wpm 분당 글자" }, // P2-57
  { id: "emoji", cat: "text", path: "/text/emoji-special-characters/", title: "이모지 · 특수문자 복사", seo: "이모지 복사 · 특수문자 모음 — 하트 이모지, 주식·인스타 감성 특수문자, 텍스트 이모티콘", h1: "이모지 · 특수문자 복사 — 상황별 이모지, 특수문자 모음, 텍스트 이모티콘까지", desc: "업무 공지나 블로그 제목에 넣을 이모지와 특수문자를 한글로 찾아요. 누르면 바로 복사되고, 뜻도 같이 보여요. 동그라미 숫자(①)나 (╥﹏╥) 같은 텍스트 이모티콘도 있어요.", hook: "상황별 이모지·특수문자, 누르면 바로 복사.", meta: "1,800여 개 · 뜻 풀이 · 템플릿", kw: "이모지 이모지 복사 이모티콘 이모티콘 복사 특수문자 특수문자 복사 특수기호 기호 모음 특수문자 모음 특수문자표 하트 특수문자 하트 이모지 하트 기호 하트 복사 ♥ ♡ 별 특수문자 별 기호 ★ ☆ 화살표 특수문자 화살표 기호 → 당구장 표시 ※ 체크 표시 체크 이모지 ✔ ✅ 동그라미 숫자 원문자 원숫자 ① 괄호 숫자 낫표 겹낫표 「」 『』 꺾쇠 말머리 기호 글머리 기호 블로그 꾸미기 인스타 꾸미기 목록 꾸미기 번호 이모지 1\uFE0F⃣ 숫자 이모지 일괄 삽입 줄 앞에 이모지 구분선 emoji copy special characters symbols 웃는 이모지 우는 이모지 웃는 얼굴 이모지 하트 이모지 종류 불 이모지 불 이모지 의미 로켓 이모지 로켓 이모지 의미 박수 이모지 엄지척 이모지 반짝이 이모지 주식 이모지 주식 상승 이모지 상승 차트 이모지 돈 이모지 돈 이모지 복사 재테크 이모지 공모주 이모지 과녁 이모지 트로피 이모지 확성기 이모지 공지 이모지 압정 이모지 업무 이모지 인스타 특수문자 인스타 감성 특수문자 인스타 스토리 이모지 카톡 상태메시지 이모지 카톡 이모지 블로그 제목 특수문자 네이버 블로그 꾸미기 쇼츠 제목 특수문자 유튜브 설명란 이모지 다이어리 이모지 감성 다이어리 깃허브 이모지 README 이모지 github emoji shortcode 텍스트 이모티콘 카오모지 kaomoji 오마이갓 이모티콘 디스코드 이모티콘 로마 숫자 특수문자 Ⅰ Ⅱ Ⅲ 십자가 특수문자 꽃 특수문자 깃발 이모지 구분선 특수문자 이모지 의미 이모지 뜻 윈도우 이모지 단축키 윈도우 마침표 맥 이모지 단축키 아이폰 이모지 갤럭시 이모지" }, // P2-57, P2-68 상황별 탭·특수문자·텍스트 이모티콘·의미
  { id: "instafont", cat: "text", path: "/text/insta-font/", title: "인스타 폰트 변환기", seo: "인스타 폰트 변환기 — 인스타그램 글씨체 바꾸기, 굵게·필기체·이중선 영문 특수문자", h1: "인스타 폰트 변환기 — 영문·숫자를 𝐁𝐨𝐥𝐝 𝓢𝓬𝓻𝓲𝓹𝓽 Ⓒⓘⓡⓒⓛⓔ로", desc: "영문과 숫자를 굵게(𝐁𝐨𝐥𝐝)나 필기체(𝓢𝓬𝓻𝓲𝓹𝓽) 같은 24가지 모양으로 바꿔 하나씩 복사해요. 인스타그램 소개나 카톡 프로필에 붙여 넣으면 그대로 보여요. 한글에는 괄호·기호 꾸밈만 붙일 수 있어요.", hook: "인스타 소개글 영문을 𝓢𝓬𝓻𝓲𝓹𝓽·𝐁𝐨𝐥𝐝로.", meta: "24가지 글씨 · 한글 꾸밈", kw: "인스타 폰트 인스타 폰트 변환기 인스타그램 폰트 인스타그램 폰트 변환기 인스타 글씨체 인스타 글꼴 인스타 소개 폰트 인스타 바이오 인스타 닉네임 특수문자 영어 폰트 변환 영어 특수문자 영어 필기체 필기체 변환 굵은 글씨 볼드체 이탤릭 고딕체 이중선 동그라미 영어 네모 영어 취소선 밑줄 텍스트 폰트 생성기 글씨체 변환기 fancy text font generator instagram fonts 카톡 프로필 꾸미기 감성 닉네임" }, // P2-68
  { id: "aptmap", cat: "house", path: "/apt-map/", title: "역세권 아파트 지도", seo: "역세권 아파트 지도 — 사회초년생 20평대 실거래가, 가격대별 2억대·3억대·4억대", h1: "역세권 아파트 지도", desc: "역에서 직선 1km 안에 있는 300세대 이상, 전용 40~60㎡(20평대) 아파트를 지도에 띄워요. 가격은 국토교통부 실거래가 중위값이고, 2억 미만부터 8억대까지 가격대별로 나눠 봐요. 거래 완료 기록이라 지금 호가와 다를 수 있고, 투자 권유가 아니에요.", hook: "20평대 역세권 아파트, 가격대별로 지도에서.", meta: "실거래 중위값 · 역 1km · 매달 갱신", kw: "아파트 지도 역세권 아파트 역세권 아파트 지도 역세권 20평대 20평대 아파트 24평 전용 59 전용 49 소형 아파트 싼 아파트 제일 싼 아파트 저렴한 아파트 2억 아파트 3억 아파트 4억 아파트 5억 아파트 2억대 3억대 4억대 아파트 실거래가 실거래가 조회 아파트 시세 아파트 가격 지하철역 근처 아파트 역 근처 아파트 도보 10분 사회초년생 내 집 마련 첫 집 신혼부부 아파트 서울 경기 인천 부산 대구 수도권 아파트 아파트 매매 국토부 실거래" }, // P2-63b
];
const UTIL_RANK = ["pdfmerge", "img2pdf", "pdf2img", "charcount", "imgcompress", "removebg", "imgmerge", "heic", "qr", "timer", "pdfsplit", "salary", "juhyu", "severance", "unemp", "age", "pyeong", "stopwatch", "docx2pdf", "hwpview", "dday", "stockquiz", "avgdown", "dca", "ostax", "rsibt", "compound", "possize", "linebreak", "readtime", "emoji", "instafont", "aptmap", "splitprint"]; // P2-73 splitprint // P2-68 instafont // P2-63b aptmap // P2-57 linebreak·readtime·emoji // P2-56 possize // P2-55 compound // P2-50 stockquiz(투자) // P2-51 avgdown // P2-52 dca // P2-53 ostax // P2-54 rsibt // P2-45 돈 계산기 4종, P2-46 imgmerge, P2-47 heic, P2-48 qr
const NEXT = {
  pdfmerge: ["pdfsplit", "img2pdf", "imgcompress"],
  pdfsplit: ["pdfmerge", "pdf2img", "img2pdf"],
  img2pdf: ["pdfmerge", "imgcompress", "pdfsplit"],
  docx2pdf: ["pdfmerge", "hwpview", "pdfsplit"], // P2-65 만든 PDF 합치기 · 한글 문서도
  hwpview: ["pdfmerge", "docx2pdf", "pdfsplit"], // P2-64 만든 PDF 합치기 → 워드 문서도 → 나누기 (P2-64d 한글 PDF 변환 통합)
  imgcompress: ["img2pdf", "pdfmerge", "charcount"],
  charcount: ["readtime", "linebreak", "emoji"], // P2-57 글쓰기 툴끼리 잇기
  dday: ["age", "timer", "charcount"],
  timer: ["stopwatch", "dday", "charcount"],
  stopwatch: ["timer", "dday", "charcount"], // P2-77 반응속도 게임(오락실) → 툴
  age: ["dday", "pyeong", "salary"], // P2-77 띠별 운세(오락실) → 툴
  pyeong: ["age", "dday", "charcount"],
  pdf2img: ["imgcompress", "img2pdf", "pdfsplit"],
  removebg: ["imgcompress", "img2pdf", "pdf2img"], // P2-26
  imgmerge: ["imgcompress", "img2pdf", "removebg"], // P2-46
  heic: ["imgcompress", "imgmerge", "img2pdf"], // P2-47
  qr: ["removebg", "imgcompress", "img2pdf"], // P2-48 로고 배경 지우기 → QR
  splitprint: ["imgcompress", "img2pdf", "heic"], // P2-73 인쇄 전 용량·형식 정리 → 사진을 A4 PDF로 → 아이폰 사진 변환
  salary: ["juhyu", "severance", "unemp"], // P2-45
  juhyu: ["salary", "unemp", "severance"], // P2-45
  severance: ["unemp", "salary", "juhyu"], // P2-45
  unemp: ["severance", "salary", "juhyu"], // P2-45
  stockquiz: ["rsibt", "dca", "possize"], // P2-50 // P2-56 투자 툴끼리 잇기: 같은 데이터 RSI 백테스트·적립식 → 매매 수량
  avgdown: ["possize", "dca", "ostax"], // P2-51 // P2-56 물타기 대신 손절 기준 → 분할 매수(적립식) → 팔 때 세금
  dca: ["compound", "rsibt", "avgdown"], // P2-52 // P2-56 가정 수익률 복리와 비교 → 같은 데이터 RSI 전략 → 평단
  ostax: ["avgdown", "compound", "possize"], // P2-53 // P2-56 평단(취득가) → 배당세 → 익절 이익
  rsibt: ["possize", "stockquiz", "dca"], // P2-54 // P2-56 RSI 손절 → 수량 계산, 같은 데이터 주가 예측·적립식
  compound: ["dca", "ostax", "avgdown"], // P2-55 복리로 본 적립 → 실제 가격 적립식 백테스트 → 세금
  possize: ["avgdown", "rsibt", "stockquiz"], // P2-56 손절 대신 물타기? 평단 비교 → 손절 넣은 RSI 백테스트 → 차트 연습
  linebreak: ["charcount", "readtime", "emoji"], // P2-57 정리한 글 → 글자수 → 읽기 시간 → 꾸미기
  readtime: ["charcount", "linebreak", "emoji"], // P2-57 글자수 ↔ 읽기 시간 ↔ 정리 ↔ 꾸미기
  emoji: ["instafont", "linebreak", "charcount"], // P2-57, P2-68 이모지 → 영문 글씨 꾸미기 → 정리 → 글자수
  instafont: ["emoji", "charcount", "linebreak"], // P2-68 글씨 꾸민 뒤 이모지 더하기 → 글자수(인스타 소개 150자)
  aptmap: ["salary", "pyeong", "severance"], // P2-63b 내 연봉 실수령액 → 평수 환산 // P2-77 복리 계산기(오락실 투자) → 퇴직금
};
const utilById = Object.fromEntries(UTILS.map((x) => [x.id, x]));
const anyById = { ...toolById, ...utilById };
// ---------- P2-84 대표님: 툴·게임 이름은 짧게 ----------
// 화면 이름(title)과 상세 h1은 짧은 이름. 검색어가 든 긴 제목은 <title>(seo)·meta·「자세히 보기」 첫 제목(longH1)에 남기고, 옛 이름은 검색 색인 kw에 넣음
const SHORT_NAME = {
  pdfmerge: "PDF 합치기", pdfsplit: "PDF 나누기", img2pdf: "JPG to PDF", pdf2img: "PDF to JPG", docx2pdf: "DOCX 뷰어", hwpview: "HWP 뷰어",
  splitprint: "분할 인쇄", imgcompress: "이미지 압축", removebg: "배경 지우기", imgmerge: "사진 이어붙이기", heic: "HEIC to JPG", qr: "QR코드",
  charcount: "글자수 세기", linebreak: "줄바꿈 정리", readtime: "읽기 시간", emoji: "특수문자", instafont: "인스타 폰트",
  salary: "연봉 실수령액", juhyu: "주휴수당", severance: "퇴직금", unemp: "실업급여", timer: "타이머", stopwatch: "스톱워치", age: "만 나이", dday: "디데이",
  pyeong: "평수 계산", aptmap: "역세권 아파트 지도",
  stockquiz: "주가 예측", dca: "적립식 백테스트", avgdown: "물타기", ostax: "해외주식 양도세", compound: "복리·배당", rsibt: "RSI 백테스트", possize: "포지션 계산",
  rpg: "펭귄 RPG", hellchosun: "헬조선", hell: "지옥 31", life: "Life Game", examcat: "커닝냥이", stack: "블록 쌓기", reaction: "반응속도", mines: "지뢰찾기",
  today: "띠별 운세", tarot: "타로", saju: "사주", personality: "성격 유형", birthday: "생일 운세", namematch: "이름 궁합", draw: "사다리·돌림판", fortune2027: "2027 신년운세",
};
const PAGE_OBJ = { examcat: EXAMCAT_PAGE, hell: HELL_PAGE, hellchosun: HC_PAGE, rpg: RPG_PAGE, saju: SAJU_PAGE };
for (const x of [...TOOLS, ...UTILS]) {
  const n = SHORT_NAME[x.id];
  if (!n) throw new Error(`P2-84 짧은 이름 없음: ${x.id}`);
  const longH1 = x.h1 || x.title;
  x.seo = x.seo || longH1; // 옛 h1(검색어가 든 긴 제목)을 <title>로
  x.kw = [...new Set([x.title, longH1.split(" — ")[0], ...(x.kw || "").split(" ")].filter(Boolean))].join(" "); // 옛 이름으로 찾아도 나오게
  x.longH1 = longH1;
  x.oldTitle = x.title; // P2-86 본문 속 「옛 이름」도 내부 링크로 잇기 위해 남김
  x.title = n; x.h1 = n;
  const P = PAGE_OBJ[x.id];
  if (P) { P.longH1 = P.h1; P.title = n; P.h1 = n; }
}
const TOOL_RANK = [...UTIL_RANK, ...FUN_RANK]; // P2-49 툴 전체(실용 + 운세·재미) 노출 순서
const catName = (k) => (UCATS[k] || CATS[k]).name;

// ---------- 공통 조각 ----------
// P2-49 운세·재미 툴 / 오락실 게임으로 문구 분리
// P2-83 푸터 면책 문단(DISCLAIMER·DISCLAIMER_PLAY) 삭제: 전문은 /disclaimer/ 쪽
const SAFE = "파일은 서버로 전송하지 않습니다. 지금 쓰는 브라우저 안에서 처리해요.";
// 툴 페이지 CSP: 스크립트는 자체 파일 + 애드센스·GA 도메인만. 파일 데이터를 보낼 수 있는 connect-src도 자체·Google 광고/통계로 한정
const GDOM = "https://*.google.com https://*.google.co.kr https://*.googlesyndication.com https://*.doubleclick.net https://*.googleadservices.com https://*.adtrafficquality.google https://*.gstatic.com https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com";
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${GDOM}`, // 'unsafe-inline': 애드센스 push·GA 초기화 인라인 코드용
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' ${GDOM}`,
  `frame-src ${GDOM}`,
  "worker-src 'self' blob:",
  "media-src 'self' blob: data:", // P2-23 타이머 알림음(직접 만든 WAV)·PiP 영상
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
const adSlot = (name) =>
  cfg.adsenseClient && cfg.adsenseSlot
    ? `<div class="ad" aria-label="광고"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(cfg.adsenseClient)}" data-ad-format="auto" data-full-width-responsive="true" data-ad-slot="${esc(cfg.adsenseSlot)}" data-slot-name="${name}"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`
    : "";
// 툴 페이지용: 광고 높이를 미리 확보(CLS 방지). 광고 코드가 없으면 출력하지 않음
const adSlotFixed = (name) =>
  cfg.adsenseClient && cfg.adsenseSlot
    ? `<div class="ad ad-fixed" aria-label="광고"><ins class="adsbygoogle" style="display:block;min-height:250px" data-ad-client="${esc(cfg.adsenseClient)}" data-ad-format="auto" data-full-width-responsive="true" data-ad-slot="${esc(cfg.adsenseSlot)}" data-slot-name="${name}"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`
    : "";

const blocks = (arr = [], hTag = "h3") => arr.map((b) => `<${hTag}>${t(b.h)}</${hTag}>${fill(b.p).split(/\n+/).map((p) => `<p>${esc(p)}</p>`).join("")}`).join("");

const faqHtml = (faq = []) =>
  faq.length
    ? `<section class="faq"><h2>자주 묻는 질문</h2>${faq.map((f) => `<details><summary>${t(f.q)}</summary><p>${t(f.a)}</p></details>`).join("")}</section>`
    : "";

const faqLd = (faq = []) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faq.map((f) => ({ "@type": "Question", name: fill(f.q), acceptedAnswer: { "@type": "Answer", text: fill(f.a) } })),
});

// 기존 콘텐츠(오락실) 경로면 「홈 › 펭귄 오락실 › …」로 위치를 보여 줌
const withPlay = (items) => (items.length > 1 && Object.keys(CATS).some((k) => items[1][1] === `/${k}/`) ? [items[0], [SPLIT ? "게임" : PLAY.name, PLAY.path], ...items.slice(1)] : items); // P2-77 분리 후에는 「홈」이 오락실 첫 화면이라 「게임」
// P2-77 오락실 쪽 경로 목록이면 「홈」(/)은 오락실 첫 화면 주소
const crumbs = (items0) => { const items = withPlay(items0); const onPlay = SPLIT && isPlayPath(items[items.length - 1][1]); return {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it[0], item: onPlay && it[1] === "/" ? cfg.playUrl + "/" : abs(it[1]) })),
}; };
const crumbHtml = (items0, items = withPlay(items0)) =>
  `<nav class="crumbs" aria-label="현재 위치">${items.map((it, i) => (i < items.length - 1 ? `<a href="${u(it[1])}">${esc(it[0])}</a>` : `<span>${esc(it[0])}</span>`)).join(" › ")}</nav>`;

const toolCard = (tool, rank) =>
  `<a class="card c-${tool.cat}" href="${u(tool.path)}">${rank ? `<span class="rank">${rank}</span>` : ""}<span class="card-art">${ART[tool.id]}</span><span class="card-body"><strong>${esc(tool.title)}</strong></span></a>` // P2-83 그림 + 이름만(분류·한 줄 설명·메타 줄 삭제);

// P2-84 큰 카드 → 본 사이트 「이어서 쓰기 좋은 툴」과 같은 짧은 행(recoRows, reco-short). rowHtml이 아래에 있어 함수로 늦게 부름
const recoHtml = (ids, heading = "이것도 해 보세요") => recoRows(ids, heading, "reco-short");

// ---------- 서랍 시스템 (P2-14): 홈·카테고리·오락실이 같은 부품을 씀 ----------
// 서랍(drawer) = 흰 바탕 상자 + 카테고리 색 손잡이·머리글. 안에는 툴 행(row: 아이콘 + 이름 + 한 줄 설명)
// 행 목록이라 툴이 몇 개든 빈칸이 생기지 않고, 서랍들은 CSS 다단(column)으로 높이를 맞춰 흘려 넣음
// P2-25 즐겨찾기 별 버튼(SVG). 상태(aria-pressed)는 favs.js가 이 기기의 저장값으로 맞춤
const STAR_SVG = '<svg class="fav-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.6l2.9 6 6.5.8-4.8 4.5 1.2 6.5L12 17.2l-5.8 3.2 1.2-6.5L2.6 9.4l6.5-.8z"/></svg>';
const favBtn = (x, cls = "") => `<button type="button" class="fav${cls ? " " + cls : ""}" data-fav="${esc(x.id)}" aria-pressed="false" aria-label="${esc(x.title)} 즐겨찾기에 추가">${STAR_SVG}</button>`;
// P2-83 행 = 그림 + 이름(NEW 표시·한 줄 설명 삭제. hook 데이터는 검색·meta에 그대로 씀)
const rowHtml = (x) =>
  `<li class="has-fav">${favBtn(x, "fav-row")}<a class="row" href="${u(x.path)}"><span class="row-art">${ART[x.id]}</span><span class="row-body"><b>${esc(x.title)}${x.beta ? ' <em class="beta">베타</em>' : ""}</b></span><span class="row-go" aria-hidden="true">›</span></a></li>`;
const drawerHtml = ({ tone, name, href = "", sub = "", tools, ext = [], extra = "", tag = "h2" }) =>
  `<section class="drawer t-${tone}"><header class="drawer-head"><span class="drawer-pull" aria-hidden="true"></span><${tag} class="drawer-name">${href ? `<a href="${u(href)}">${esc(name)}</a>` : esc(name)}</${tag}></header><ul class="rows">${tools.map(rowHtml).join("")}${ext.map(extRowHtml).join("")}</ul>${extra}</section>`;
// 12/5 대표님: 모든 툴 묶음은 이름 가나다순(한글 먼저, 그다음 영문 ABC)
const isHan = (t) => /^[가-힣]/.test(t);
const koRank = (t) => (/^\d/.test(t) ? 0 : isHan(t) ? 1 : 2); // 12/6 숫자로 시작(2027 신년운세) → 한글 → 영문
const byKoName = (a, b) => koRank(a.title) - koRank(b.title) || a.title.localeCompare(b.title, "ko");
const utilsIn = (k) => TOOL_RANK.map((id) => anyById[id]).filter((x) => x.cat === k || (x.also || []).includes(k)).sort(byKoName); // P2-49 운세·재미 포함
// 세화산업의 다른 서비스(외부 사이트, 새 창). iframe·코드 가져오기 없이 링크만 검
const FAMILY = { id: "family", name: "랜덤7942", url: "https://www.random7942.com/", hook: "가입 없이 낯선 사람과 아이디어 나누기 · 익명 브레인스토밍" };
const PLAY_FAMILY = false; // P2-77 랜덤7942 링크를 오락실 쪽에 둘지(COO 확인 후 true). 본 사이트에는 두지 않음(대표님 결정)
const CHAT = { name: "랜덤채팅" }; // P2-61 랜덤7942 단독 서랍 이름(「세화 패밀리」보다 하는 일이 바로 보임). 홈 서랍·검색·즐겨찾기 분류명
// P2-61 외부 행도 툴 행과 같은 형식(즐겨찾기 별 + 아이콘 + 이름 + 한 줄 설명 + ›). 새 창은 「새 창 ↗」 표시와 sr 문구로 알림
const extRowHtml = (f) =>
  `<li class="has-fav">${favBtn({ id: f.id, title: f.name }, "fav-row")}<a class="row ext" href="${f.url}" target="_blank" rel="noopener"><span class="row-art">${ART[f.id]}</span><span class="row-body"><b>${esc(f.name)} <em class="ext-tag">새 창 ↗</em><span class="sr"> (새 창, 외부 사이트)</span></b></span><span class="row-go" aria-hidden="true">›</span></a></li>`;
const firstSentence = (s) => s.split(/(?<=[.?!요])\s/)[0]; // 12/4·P2-83 설명은 첫 문장만
const recoRows = (ids, heading, cls = "") => `<section class="reco${cls ? " " + cls : ""}"><h2>${heading}</h2><ul class="rows rows-flow">${ids.map((id) => rowHtml(anyById[id])).join("")}</ul></section>`;

// P2-69 C12 「결과 복사」(결과 카드 글 + 주소) 추가. app.js NALGI.shareBar와 같은 모양
const shareBar = (opts = {}) =>
  `<div class="share" data-share-title="${esc(opts.title || "")}" data-share-text="${esc(opts.text || "")}" data-share-path="${esc(opts.path || "")}">
  <button type="button" class="btn" data-act="share">공유하기</button>
  <button type="button" class="btn ghost" data-act="text">결과 복사</button>
  <button type="button" class="btn ghost" data-act="copy">링크 복사</button>
  <button type="button" class="btn ghost" data-act="image">결과 이미지 저장</button>
</div>`;

// ---------- P2-35 기술 SEO: 검색 결과 제목·설명 보정 + 사이트 전체 구조화 데이터 ----------
// 짧거나 검색어가 빠진 제목·설명만 여기서 보정(원고는 그대로). 주소 기준이라 호출부를 고치지 않아도 됨
const SEO_DESC = {
  "/about/": () => `${cfg.siteName} 소개: 직장인을 위한 문서·사진·계산 툴(서류 작업·이미지 작업·글쓰기·계산기·날짜·시간·부동산)을 어떤 원칙(브라우저 안에서 처리, 한계까지 적는 설명)으로 운영하는지, 운영자 ${cfg.operator} 안내.`,
  "/privacy/": () => `${cfg.siteName} 개인정보처리방침: 툴에 넣은 파일과 입력값을 서버로 보내지 않는 원칙, Google AdSense 광고 쿠키${cfg.gaId ? "와 Google Analytics 방문 통계" : ""}, 국외 이전, 문의처 안내.`,
  "/terms/": () => `${cfg.siteName} 이용약관: 서비스 내용, 서비스 변경·중단, 이용자의 의무, 저작권, 책임의 제한, 준거법과 분쟁 해결 안내.`,
  "/disclaimer/": () => `${cfg.siteName} 면책고지: 툴 결과물은 원본과 함께 확인해 주세요. 운세·재미 툴의 운세·테스트는 오락용이며 의학·법률·재정·심리 진단을 대신하지 않아요.`,
  "/contact/": () => `${cfg.siteName} 문의: 오류 제보, 의견, 제휴 문의는 이메일 ${cfg.contactEmail}로 보내 주세요. 문의할 때 알려 주시면 좋은 내용과 답변 안내.`,
  "/licenses/": () => `${cfg.siteName}가 쓰는 오픈소스 라이브러리(pdf-lib, pdf.js, fflate, libheif, qrcode-generator 등)와 글꼴(Pretendard, Black Han Sans)의 버전·라이선스 안내.`, // P2-47 libheif, P2-48 qrcode-generator
  "/editorial/": () => `${cfg.siteName}가 툴 설명과 오락실 해설을 만들고 검수하는 기준: 실제 파일로 확인, 직접 작성과 사람 검수, 단정하지 않는 표현, 계산 방식 공개.`,
};
// 제목 보정: ① 오락실 카테고리(나의 성격 등)는 이름만 있으면 안에 든 콘텐츠 이름을 붙임 ② 오락실 툴에 seo 제목이 없으면 h1(검색어가 든 긴 제목)을 씀
function seoTitle(p, title) {
  const k = Object.keys(CATS).find((c) => p === `/${c}/`);
  if (k && title === CATS[k].name) {
    const names = []; let len = title.length + 3;
    for (const x of TOOLS.filter((x) => x.cat === k)) { if (len + x.title.length > 30 && names.length) break; names.push(x.title); len += x.title.length + 1; }
    return names.length ? `${title} — ${names.join("·")}` : title;
  }
  const tool = TOOLS.find((x) => x.path === p);
  if (tool && !tool.seo && title === tool.title && tool.h1) return tool.h1;
  return title;
}
// 사이트 전체 Organization·WebSite. 실제 주소 검색 기능이 없어서 SearchAction은 넣지 않음(홈 검색은 화면 안에서만 동작)
const ORG_ID = () => abs("/#organization");
const siteLd = (play = false) => [
  { "@context": "https://schema.org", "@type": "Organization", "@id": ORG_ID(), name: cfg.operator, url: abs("/"), email: cfg.contactEmail },
  play // P2-77 오락실 쪽은 오락실 WebSite(운영자는 같음)
    ? { "@context": "https://schema.org", "@type": "WebSite", "@id": cfg.playUrl + "/#website", name: cfg.playName, url: cfg.playUrl + "/", inLanguage: "ko", publisher: { "@id": ORG_ID() } }
    : { "@context": "https://schema.org", "@type": "WebSite", "@id": abs("/#website"), name: cfg.siteName, url: abs("/"), inLanguage: "ko", publisher: { "@id": ORG_ID() } },
];
// 페이지별 구조화 데이터 정리: Google 소프트웨어 앱 리치 결과는 평점(aggregateRating)이나 리뷰(review)가 필수 → 실제 평점이 없는 WebApplication은
// 서치 콘솔에 「잘못된 항목」으로 잡히므로 빼고(평점을 지어내지 않음), 운영자 Organization에는 주소(@id·url)를 채움
function cleanLd(list) {
  return list.filter((o) => !(o && o["@type"] === "WebApplication" && !o.aggregateRating && !o.review)).map((o) => {
    if (o && o.publisher && o.publisher["@type"] === "Organization" && o.publisher.name === cfg.operator && !o.publisher.url) return { ...o, publisher: { ...o.publisher, "@id": ORG_ID(), url: abs("/") } };
    return o;
  });
}

// P2-62 다크/라이트 모드(랜덤7942와 같은 방식). 키 pt_theme = "dark" | "light" | 없음(시스템 설정 따름)
// ① <head> 맨 앞 인라인 스크립트가 CSS를 그리기 전에 html[data-theme]을 정함 → 첫 프레임부터 고른 모드(깜빡임 없음)
//    CSP: script-src에 이미 'unsafe-inline'이 있어(애드센스 push·GA 초기화용) 그대로 허용됨. 해시를 추가하면 'unsafe-inline'이 무시돼 광고 인라인 코드가 막히므로 해시는 넣지 않음
// ② 버튼 글자는 「눌렀을 때 바뀔 모드」. 두 글자를 모두 넣고 CSS가 data-theme으로 하나만 보여 줌(스크립트 실행 전에도 글자가 맞음)
// 12/5 대표님: 펭귄 툴즈·오락실 모드 연동 — 두 주소가 함께 읽는 쿠키(pt_theme, .penguintools.kr)를 먼저 보고, 없으면 각자 localStorage
const THEME_HEAD = `<script>(function(){var d=document.documentElement,t=null,m=document.cookie.match(/(?:^|; )pt_theme=(dark|light)/);try{t=m?m[1]:localStorage.getItem("pt_theme")}catch(e){}if(t!=="dark"&&t!=="light")t=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";d.setAttribute("data-theme",t)})()</script>`; // P2-62
const THEME_BTN = `<button type="button" class="theme-btn" data-theme-toggle aria-label="다크 모드로 바꾸기" title="다크/라이트 전환"><span class="tt-to-dark">다크</span><span class="tt-to-light">라이트</span></button>`; // P2-62

// ---------- P2-75 툴 페이지 「마지막 업데이트 · 이 툴을 시험한 방법」 ----------
// 날짜는 seo-lastmod.json(내용이 실제로 바뀐 날)을 씀. 페이지를 쓸 때는 자리표시(LM_ISO·LM_KO)만 넣고,
// 빌드 끝에서 lastmod를 계산한 뒤 dist 파일의 자리표시를 날짜로 바꿈 → 지문은 날짜와 무관하게 안정적
const LM_ISO = "@@PT_LASTMOD_ISO@@", LM_KO = "@@PT_LASTMOD_KO@@";
const koDate = (d) => { const [y, m, dd] = d.split("-").map(Number); return `${y}년 ${m}월 ${dd}일`; };
const toolTestMissing = [];
function toolMetaHtml(p) {
  const x = UTILS.find((y) => y.path === p) || TOOLS.find((y) => y.path === p);
  if (!x) return "";
  const test = TOOL_TESTS[x.id];
  if (!test && utilById[x.id]) toolTestMissing.push(p);
  const rev = utilById[x.id] && TOOL_EX.tools[x.id] ? TOOL_EX.reviewed : ""; // P2-78 최종 검토일 = 사용 예시를 화면에서 다시 잰 날
  return `<div class="tool-meta"><p class="tm-upd"><span>마지막 업데이트 <time datetime="${LM_ISO}">${LM_KO}</time></span>${rev ? `<span>최종 검토일 <time datetime="${rev}">${koDate(rev)}</time></span>` : ""}<a href="${u("/updates/")}">업데이트 기록</a></p>${test ? `<p class="tm-test"><b>이 툴을 시험한 방법</b> ${t(test)}</p>` : ""}</div>`;
}
// 본문의 첫 page-head 머리 바로 뒤에 넣음(없으면 경로 표시 뒤, 그것도 없으면 맨 앞)
function insertAfterHead(body, html) {
  const m = /<header class="page-head[^"]*"[^>]*>[\s\S]*?<\/header>/.exec(body);
  if (m) return body.slice(0, m.index + m[0].length) + html + body.slice(m.index + m[0].length);
  const c = body.indexOf("</nav>");
  return c >= 0 ? body.slice(0, c + 6) + html + body.slice(c + 6) : html + body;
}

// ---------- P2-83 「자세히 보기」 접기 ----------
// 쪽 원고에서 MORE 표시 뒤 ~ 마지막 </article> 앞까지를 <details> 하나로 감쌈. 글은 HTML에 그대로 있고(display:none 아님, 사용자·검색엔진 같은 HTML),
// 구조화 데이터(FAQPage 등)는 <head>에 그대로. 광고 칸은 접힌 상자 안에 두지 않고 상자 바로 뒤로 꺼냄. 시험 기록(tool-meta)은 상자 안 맨 끝
const MORE = "<!--pt-more-->";
const AD_RE = /<div class="ad[^"]*" aria-label="광고">[\s\S]*?<\/script><\/div>/g;
function foldMore(body, tmeta = "", label = "자세히 보기") {
  const i = body.indexOf(MORE);
  let end = body.lastIndexOf("</article>");
  if (end < i) end = body.length;
  const ads = [];
  const inner = body.slice(i + MORE.length, end).replace(AD_RE, (m) => (ads.push(m), ""));
  return `${body.slice(0, i)}<details class="more"><summary>${esc(label)}</summary><div class="more-body">${inner}${tmeta}</div></details>${ads.join("")}${body.slice(end)}`;
}
// P2-86 접기 제목: 「자세히 보기」 대신 쪽 주제가 드러나는 말(툴 → 「○○ 사용법과 주의사항」). layout({ more })로 따로 줄 수도 있음
const MORE_FUN = { fortune2027: "읽는 법과 정미년 이야기", draw: "쓰는 법과 활용", tarot: "보는 법과 카드 해석", saju: "보는 법과 풀이 기준", personality: "검사 방법과 유형 해석" };
function moreLabel(p, body, site) {
  if (p === "/" ) return site === "play-home" ? `${cfg.playName} 소개와 게임 고르는 법` : `${cfg.siteName} 소개와 툴마다 하는 일`;
  const ut = UTILS.find((x) => x.path === p);
  if (ut) return `${ut.title} 사용법과 주의사항`;
  const tl = TOOLS.find((x) => x.path === p);
  if (tl) return `${tl.title} ${MORE_FUN[tl.id] || (tl.cat === "fun" ? "보는 법과 결과 해석" : "하는 법과 결과 해석")}`;
  const ck = Object.keys(UCATS).find((k) => p === `/${k}/`);
  if (ck) return `${UCATS[ck].name} 툴, 상황별로 고르는 법`;
  if (p === PLAY.path) return `${PLAY.name} 게임 고르는 법`;
  if (p === "/guide/") return "가이드 읽는 법과 글마다 다루는 내용";
  if (p.startsWith("/guide/")) { const h = (body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]; if (h) return `${h.replace(/<[^>]+>/g, "").split(" — ")[0].trim()} 본문 읽기`; }
  return "자세히 보기";
}

// P2-77 play: 오락실 쪽 화면(메뉴·푸터·로고)인지. 경로로 정하고, 오락실 첫 화면처럼 경로가 겹치는 쪽은 site로 지정
function layout({ title: title0, desc: desc0, path: p, body, scripts = [], jsonld = [], noindex = false, ogType = "website", fullTitle = false, wide = false, csp = false, vendor = [], site = "", more = "" }) {
  const play = site ? site.startsWith("play") : isPlayPath(p);
  const own = play && SPLIT; // 오락실이 자기 주소(play.)로 따로 서 있는지
  const siteNm = own ? cfg.playName : cfg.siteName;
  const title = fullTitle ? title0 : seoTitle(p, title0);
  const desc = SEO_DESC[p] ? SEO_DESC[p]() : desc0;
  // 제목이 길면(사이트 이름 포함 40자 초과) 「| 펭귄 툴즈」를 빼서 검색어가 잘리지 않게 함. 사이트 이름은 WebSite 구조화 데이터로 따로 알림
  const pageTitle = fullTitle || `${title} | ${siteNm}`.length > 40 ? title : `${title} | ${siteNm}`;
  if (!noindex && site !== "play-home") sitemap.push(p);
  const tmeta = toolMetaHtml(p); // P2-75 툴 페이지 머리 아래 「마지막 업데이트 · 시험한 방법」
  if (body.includes(MORE)) body = foldMore(body, tmeta, more || moreLabel(p, body, site)); // P2-83 툴·게임·운세 아래 긴 글은 「자세히 보기」 한 줄로 접음(시험 기록도 그 안 맨 끝)
  else if (tmeta) body = body.includes("</article>") ? body.replace(/<\/article>(?![\s\S]*<\/article>)/, tmeta + "</article>") : insertAfterHead(body, tmeta); // 12/4 홈·툴 정리: 툴이 제목 바로 아래 오게 맨 끝으로
  const ld = [...siteLd(own), ...cleanLd(jsonld)];
  const canon = site === "play-home" ? cfg.playUrl + "/" : abs(p);
  return `<!doctype html>
<html lang="ko" data-base="${esc(cfg.basePath)}" data-site="${esc(cfg.siteName)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${csp ? `<meta http-equiv="Content-Security-Policy" content="${typeof csp === "string" ? csp : CSP}">` : ""}
${THEME_HEAD}
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canon}">
${noindex ? '<meta name="robots" content="noindex,follow">' : ""}
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="${esc(siteNm)}">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canon}">
<meta property="og:image" content="${abs("/assets/og.png")}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${own ? `${esc(cfg.playName)} — 게임·운세·투자 연습, ${esc(cfg.siteName)}가 만든 놀이 공간` : `${esc(cfg.siteName)} — 자주 쓰는 툴, 설치 없이 바로. PDF 합치기, JPG to PDF, 용량 줄이기, 글자수 세기, 타이머`}">
<meta property="og:locale" content="ko_KR">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff">
${cfg.googleVerification ? `<meta name="google-site-verification" content="${esc(cfg.googleVerification)}">` : ""}
${cfg.naverVerification ? `<meta name="naver-site-verification" content="${esc(cfg.naverVerification)}">` : ""}
<link rel="icon" href="${u("/assets/favicon.svg")}" type="image/svg+xml">
${own ? "" : `<link rel="alternate" type="application/rss+xml" title="${esc(cfg.siteName)}" href="${abs("/rss.xml")}">`}
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&display=swap">
<link rel="stylesheet" href="${u("/assets/style.css")}?v=${BUILD_V}">
${cfg.adsenseClient && !noindex /* P2-77 noindex 쪽에는 광고 스크립트를 넣지 않음 */ ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(cfg.adsenseClient)}" crossorigin="anonymous"></script>` : ""}
${cfg.gaId ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(cfg.gaId)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());if(!/^(localhost|127\.)/.test(location.hostname))gtag('config','${esc(cfg.gaId)}');</script>` : ""}
<script type="application/ld+json">${JSON.stringify(ld.length === 1 ? ld[0] : ld).replace(/</g, "\\u003c")}</script>
</head>
<body>
<a class="skip" href="#main">본문으로 건너뛰기</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="logo" href="${u(play ? PLAY_HOME : "/")}">${LOGO(34)}${esc(play ? cfg.playName : cfg.siteName)}</a>
    <button type="button" class="fav-menu" data-fav-menu aria-haspopup="dialog" aria-expanded="false" aria-controls="fav-pop" aria-label="내 즐겨찾기">${STAR_SVG}<span class="fav-count" hidden>0</span></button>
    ${THEME_BTN}
    ${/* P2-83 머리글 가로 묶음 탭 줄 삭제(대표님): 로고·즐겨찾기·다크·사이트 이동 알약만. 묶음 허브는 홈 카드 「모두 ›」·이동 경로·푸터로 연결 */ ""}${play ? NAV_TOOLS /* P2-78 추가 I: 오락실 헤더도 본 사이트와 같은 배치(로고 → 메뉴 → 강조 단추 → ★ → 모드) */ : NAV_PLAY /* P2-77b 본 사이트 → 오락실 바로가기(메뉴 밖, 노란 알약. 모바일에서는 메뉴 줄 맨 앞) */}
  </div>
</header>
<main id="main" class="wrap${wide ? " wide" : ""}">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <nav class="foot-links" aria-label="사이트 정보">${/* P2-83 푸터는 한 줄: 소개·법적 고지·문의(묶음 링크 줄·면책 문단·업데이트 기록·작성 기준 삭제. 묶음 허브는 홈 「모두 ›」·이동 경로로) */ ""}
      ${play ? `<a href="${TOOLS_HOME}">${esc(cfg.siteName)}</a>` : ""}<a href="${u("/about/")}">소개</a><a href="${u("/privacy/")}"><strong>개인정보처리방침</strong></a><a href="${u("/terms/")}">이용약관</a><a href="${u("/disclaimer/")}">면책고지</a><a href="${u("/licenses/")}">오픈소스 고지</a><a href="${u("/contact/")}">문의</a>
    </nav>
    <p class="copy">© ${new Date().getFullYear()} ${esc(cfg.operator)} · ${esc(play ? cfg.playName : cfg.siteName)}</p>
  </div>
</footer>
<script src="${u("/assets/app.js")}?v=${BUILD_V}" defer></script>
<script src="${u("/assets/fav-index.js")}?v=${BUILD_V}" defer></script>
<script src="${u("/assets/favs.js")}?v=${BUILD_V}" defer></script>
${vendor.map((s) => `<script src="${u(`/assets/vendor/${s}`)}?v=${BUILD_V}" defer></script>`).join("\n")}
${scripts.map((s) => `<script src="${u(`/assets/${s}`)}?v=${BUILD_V}" defer></script>`).join("\n")}
</body>
</html>`;
}

// 툴 페이지 공통 본문: 설명 → [툴] → 결과 → 공유 → 추천 → 해석 가이드 → 광고 → FAQ → 광고
function toolPage(tool, toolHtml, { scripts = [], extraBelow = "", dataJson = null } = {}) {
  const g = guides[tool.id];
  if (!g) throw new Error(`guides.${tool.id} 없음`);
  const cat = CATS[tool.cat] || UCATS[tool.cat]; // P2-49 운세·재미(UCATS.fun) 항목도 같은 틀
  const items = [["홈", "/"], [cat.name, `/${tool.cat}/`], [tool.title, tool.path]];
  const body = `
${crumbHtml(items)}
<article class="tool">
  <header class="page-head">
    <h1>${esc(tool.h1)} ${favBtn(tool, "fav-title")}</h1>
  </header>
  <section class="tool-box" id="tool">
    ${toolHtml}
  </section>
  ${recoHtml(RECO[tool.id])}
  ${adSlot("after-reco")}
  ${MORE}
  <section class="prose">
    <h2>${esc(tool.longH1)}</h2>
    <p>${t(tool.desc)}</p>
    <h2>${esc(tool.title)}, 이렇게 활용해 보세요</h2>
    <p>${t(g.intro)}</p>
    <h2>결과 해석 가이드</h2>
    ${blocks(g.guide)}
  </section>
  ${extraBelow}
  ${adSlot("mid")}
  ${faqHtml(g.faq)}
</article>
${dataJson ? `<script type="application/json" id="page-data">${JSON.stringify(dataJson).replace(/</g, "\\u003c")}</script>` : ""}`;
  write(
    tool.path,
    layout({ title: tool.seo || tool.title, desc: tool.desc, path: tool.path, body, scripts, jsonld: [faqLd(g.faq), crumbs(items)] })
  );
}

// P2-75 가이드 원고(content/guides/*.md|*.mjs) — 홈 가이드 띠·RSS에서도 쓰므로 먼저 읽음. 페이지는 빌드 끝 쪽에서 만듦
const GUIDE_MOD = await import("./content/guide-build.mjs");
const { list: GUIDES, skipped: GUIDES_SKIPPED } = await GUIDE_MOD.loadGuides(path.join(ROOT, "content", "guides"));

// ---------- 빌드 시작 ----------
fs.rmSync(DIST, { recursive: true, force: true });
fs.rmSync(DIST_PLAY, { recursive: true, force: true }); // P2-77 분리하지 않는 빌드에서 옛 결과물이 남지 않게
fs.mkdirSync(DIST, { recursive: true });
fs.cpSync(path.join(ROOT, "src", "assets"), path.join(DIST, "assets"), { recursive: true });

// 홈 배치(COO 개편): 툴은 홈에서 대표 서랍 한 곳에만 보임(also가 있으면 also[0]) → 중복 행 없음
const homeIn = (k) => TOOL_RANK.map((id) => anyById[id]).filter((x) => ((x.also || [])[0] || x.cat) === k); // P2-49 운세·재미 포함
// 서랍 순서: 툴이 많은 서랍부터(같으면 UCATS 순서). 위 3개는 윗줄, 나머지는 아랫줄
const HOME_TAIL_CATS = []; // P2-78 추가 G: house도 묶음(⑥)이라 홈 격자에 그대로 // P2-63b 「내 집 마련」은 툴 수와 상관없이 툴 서랍 맨 뒤(오락실·랜덤채팅 앞), 한 줄 전체 서랍
const homeOrder = () => Object.entries(UCATS).filter(([k]) => !HOME_TAIL_CATS.includes(k) && MAIN_CATS.includes(k)).map((e, i) => [e, homeIn(e[0]).length, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
// P2-49 데스크톱 줄 배치: 윗줄 3개(넓이 1/3). 아랫줄이 2개면 반씩, 그 밖에는 1/3씩
const cabCls0 = (i, n) => (n > 6 && i === n - 1 && (n - 3) % 3 === 1 ? "cab-full" : i < 3 || n - 3 !== 2 ? "cab-big" : "cab-wide"); // P2-50 서랍 7개면 마지막에 혼자 남는 서랍은 한 줄 전체
const nToolCabs = MAIN_CATS.length - HOME_TAIL_CATS.length; // P2-77 본 사이트 분류만 // P2-63b 내 집 마련 서랍은 배치 계산에서 빼고 한 줄 전체
const cabCls = (i, n) => (i < nToolCabs ? cabCls0(i, nToolCabs) : "cab-full"); // P2-61 툴 카테고리 배치는 그대로, 뒤에 붙는 오락실·랜덤채팅 서랍은 한 줄 전체(데스크톱 3열 행)
// P2-83 NEW 표시 전면 삭제(대표님): NEW_ITEMS·newList·NEW 띠·NEW 뱃지 없음
// P2-61 「오래 즐기는 게임」 띠(LONG_GAMES) 폐지(대표님 지시: 게임도 툴과 같은 서랍 형식). 「잠깐 쉬어 가기」 카드의 플레이 시간 표시만 남김
const PLAY_TIME = { examcat: "한 판 3분", rpg: "약 1시간 · 자동 저장", hellchosun: "한 판 15~30분", life: "한 판 5~10분" };
// P2-61 홈 「모든 툴」의 툴 카테고리 다음 서랍: 펭귄 오락실(게임 7종) → 랜덤채팅(랜덤7942 단독, 새 창)
const HOME_GAMES = ["examcat", "rpg", "hell", "hellchosun", "life", "stack", "reaction", "mines"]; // P2-74 새 게임 맨 앞
// P2-61 홈 오락실 띠(FUN_TILES) 폐지. 타일은 /play/ 허브에서만 씀(랜덤7942 타일은 허브에서도 뺌)
const funTile = (id) => {
  const x = toolById[id];
  return `<li class="has-fav">${favBtn(x, "fav-tile")}<a class="fun-tile t-${x.cat}" href="${u(x.path)}"><span class="fun-art">${ART[x.id]}</span><b>${esc(x.title)}</b></a></li>`; // P2-83 한 줄 설명 삭제
};
// ---------- P2-77 홈: 「툴 전용 사이트」로 전면 개편 ----------
// 본 사이트 홈 = 검색 + 인기 툴 → 분류별 툴 격자(툴 분류만) → 펭귄 오락실 배너 1개(P2-77b) → NEW(툴만) → 가이드 → 소개.
// 게임·운세·투자·랜덤채팅 서랍은 본 사이트 홈에서 뺌. 「장편 게임 큰 카드·NEW 띠」 노출 규칙은 오락실 첫 화면(playHome)으로 옮김
const MAIN_UTILS = UTIL_RANK.map((id) => utilById[id]).filter((x) => !isPlayPath(x.path)); // 본 사이트 툴(투자 제외)
const playCat = (x) => (CATS[x.cat] ? `${PLAY.name} · ${CATS[x.cat].name}` : catName(x.cat)); // P2-49 게임은 「오락실 · 분류」, 운세·재미는 툴 분류 이름
const SEARCH_INDEX = MAIN_UTILS.map((x) => ({ t: x.title, p: u(x.path), c: catName(x.cat), k: `${x.kw} ${x.hook}`, b: x.beta ? 1 : 0 })); // P2-77 툴만(오락실·랜덤채팅 제외)
const PLAY_ITEMS = [...HOME_GAMES.map((id) => toolById[id]), ...FUN_RANK.map((id) => toolById[id]), ...UTIL_RANK.map((id) => utilById[id]).filter((x) => isPlayPath(x.path))];
const PLAY_SEARCH = [...PLAY_ITEMS.map((x) => ({ t: x.title, p: u(x.path), c: playCat(x), k: x.kw ? `${x.kw} ${x.hook}` : x.hook })), ...TTI_KEYS.map((k) => ({ t: `2027 ${tti[k].name} 운세`, p: u(F27_PATH(k)), c: playCat(toolById.fortune2027), k: `2027 ${tti[k].name} 신년운세 ${tti[k].name} 운세 정미년 ${tti[k].name} 띠별 운세 ${fill(tti[k].fortune2027.summary)}` }))]; // P2-86 띠별 신년운세 12쪽도 검색에
const byUtilRank = UTIL_RANK.map((id) => utilById[id]);
const HOME_CORE = ["pdfmerge", "img2pdf", "pdf2img", "hwpview", "imgcompress", "heic", "charcount", "salary"]; // P2-75 홈 맨 위 실용 툴(검색 수요가 큰 문서·이미지·글쓰기·계산 대표)
const POP_NAME = { hwpview: "한글 파일 열기", salary: "연봉 실수령액" }; // P2-77 홈 인기 툴 칩의 짧은 이름
// P2-78 컨셉(대표님 2안): h1 + 부제(「직장인」은 부제·meta·소개에 명시). 타사 상표(한글·엑셀·워드 등)·「공식」류 문구는 컨셉 문구에 쓰지 않음 → 빌드 점검(CONCEPT_BAN)
const HOME_H1 = "PDF 합치기부터 연봉 계산까지 설치 없이 브라우저에서 바로 끝내는 툴"; // P2-83 대표님 3줄 제목(COO 문안)
const HOME_H1_LINES = ["PDF 합치기부터 연봉 계산까지", "설치 없이 브라우저에서", "바로 끝내는 툴"]; // 줄마다 안 꺾이게(.h1-line nowrap)
const HOME_SUB = cfg.tagline; // 「직장인을 위한 문서·사진·계산 툴 모음」
const HOME_DESC = `${cfg.tagline}. PDF 합치기·나누기, HWP·DOCX 문서 열기, 사진 용량 줄이기, 글자수 세기, 연봉 실수령액·퇴직금 계산까지 설치·가입 없이 브라우저에서 바로 써 보세요.`; // P2-86 150자 안쪽으로
const HOME_CAT_ORDER = ["pdf", "image", "text", "calc", "time", "house"]; // P2-78 추가 G 6묶음(⑥ 내 집 마련) // P2-78 상황별 5묶음 순서: 서류 낼 때 → 사진 올릴 때 → 글 쓸 때 → 월급·퇴사 계산 → 날짜·시간·생활 (P2-77 6분류 → 5묶음, 주소 그대로)
const searchForm = (ph, label) => `<form class="search" role="search" action="${u("/")}">
    <label for="tool-q">${label}</label>
    <div class="search-row"><input id="tool-q" type="search" placeholder="${ph}" autocomplete="off" aria-controls="tool-hits" aria-describedby="tool-hits-n"><span class="search-ico" aria-hidden="true"></span><ul class="hits" id="tool-hits" hidden></ul></div>
    <p class="hint" id="tool-hits-n" aria-live="polite"></p>
    <div class="fav-bar" id="fav-bar" aria-label="내 즐겨찾기"><span class="fav-bar-h">${STAR_SVG}내 즐겨찾기</span><div class="fav-bar-list"><span class="fav-empty">☆를 눌러 자주 쓰는 툴을 모아 두세요</span></div></div>
  </form>`;
// 분류 카드(격자 한 칸): 색 띠 머리 + 툴 이름 줄(그림 + 이름 + 한 줄 설명). 툴이 늘면 줄만 늘어남
// P2-77b 분류 허브 쪽도 같은 카드: o.name·o.href(UCATS 밖 분류, 예: 게임), o.tag(허브 본 카드는 h2), o.cls(넓은 카드), o.id, o.more === false면 「모두 ›」 없음(자기 쪽)
const tcatHtml = (k, tools, o = {}) => { const name = o.name || UCATS[k].name, href = o.href || `/${k}/`, tag = o.tag || "h3", id = o.id || `cat-${k}`, hid = o.id ? `tc-${o.id}` : `tc-${k}`; return `<section class="tcat t-${k}${o.cls ? " " + o.cls : ""}" id="${id}" ${o.head === false ? `aria-label="${esc(name)}"><header hidden>` : `aria-labelledby="${hid}"><header class="tcat-h">`}<${tag} id="${hid}">${o.more === false ? esc(name) : `<a href="${u(href)}">${esc(name)}</a>`}</${tag}>${o.more === false ? "" : `<a class="tcat-more" href="${u(href)}" aria-label="${esc(name)}${UCATS[k] ? " 툴" : ""} 모두 보기">보기 ›</a>`}</header><ul class="tlist">${tools.map((x) =>`<li><a href="${u(x.path)}"><span class="ti">${ART[x.id]}</span><span class="tn"><b>${esc(x.title)}${x.beta ? ' <em class="beta">베타</em>' : ""}</b></span></a></li>`).join("")}</ul></section>`; };
{
  const cats = HOME_CAT_ORDER.filter((k) => UCATS[k] && !isPlayPath(`/${k}/`));
  const body = `
<section class="hero hero-tools hero-main">
  <div class="hero-text">
    <h1 class="h1-3">${HOME_H1_LINES.map((x) => `<span class="h1-line">${esc(x)}</span>`).join("<br>")}</h1>
    <p class="lead">가입 없이 쓰고, 파일은 서버로 보내지 않아요.</p>
  </div>
  <div class="hero-side">${PLAY_BANNER()}${searchForm("", "어떤 툴을 찾으세요?")}</div>
</section>
<script type="application/json" id="tool-index">${JSON.stringify(SEARCH_INDEX).replace(/</g, String.fromCharCode(92) + "u003c")}</script>

<section class="tools-all" aria-labelledby="ta-h">
  <h2 id="ta-h" class="sr">상황별 툴</h2>
  <div class="tgrid">${cats.map((k) => tcatHtml(k, utilsIn(k))).join("")}</div>
</section>
${adSlotFixed("home")}
${MORE}<section class="prose home-about-text"><h2>${esc(cfg.siteName)}는 이런 곳이에요</h2>${introHtml(pages.home.intro)}<p>자주 여는 툴은 툴 화면에서 제목 옆 ☆를 눌러 두세요. 다음에 오면 검색창 아래에 바로 떠요. 결과가 이상하거나 이런 툴이 있었으면 싶을 때는 <a href="${u("/contact/")}">문의</a>로 메일 주시면 돼요. 고친 내용은 <a href="${u("/updates/")}">업데이트 기록</a>에 남겨요.</p><h2>툴마다 하는 일</h2><ul>${MAIN_UTILS.map((x) => `<li><a href="${u(x.path)}">${esc(x.title)}</a>: ${esc(x.hook)}</li>`).join("")}</ul></section>`; // P2-83 툴 이름 아래 설명 줄을 빼서 줄어든 본문은 소개 글을 「자세히 보기」로 접어 둠(색인 1,000자)
  write("/", layout({ title: `${cfg.siteName} — ${HOME_H1}`, fullTitle: true, wide: true, scripts: ["home.js"], desc: HOME_DESC, path: "/", body }));
}

// P2-77 펭귄 오락실 첫 화면(play.penguintools.kr/). 분리할 때만 만듦(분리 전에는 /play/가 오락실 첫 화면)
// 홈 노출 규칙(대표님): 장편 게임은 맨 위 큰 카드, 새 게임·콘텐츠는 NEW 띠
// P2-77b 대표님 지시 「원래 디자인 그대로」: 분리 전(a37d877) 펭귄 툴즈 홈과 같은 순서·부품으로 짜고 내용만 오락실 것으로 채움
//   P2-83 미니멀: 히어로(두 줄 제목 + 한 줄 설명 | 검색·즐겨찾기) → 오래 즐기는 게임 큰 카드 3장 → 서랍 3칸 → 펭귄 툴즈로 가는 한 줄 → 「자세히 보기」(소개 글)
//   (작은 제목·가장 많이 하는 8개 줄·NEW 띠·서랍 바로 가기 칩·소개 상자 삭제)
const LONG_GAMES = ["rpg", "hellchosun", "life"]; // 맨 위 큰 카드(플레이 시간이 긴 게임) // P2-77b P2-37처럼 3장
const PLAY_ABOUT = pages.playHome.intro; // P2-86 05팀이 고칠 수 있게 content/pages.mjs로 옮김(글은 그대로)
const playHomeHtml = () => {
  const featCard = (id) => { const x = toolById[id]; return `<li class="has-fav">${favBtn(x, "fav-tile")}<a class="arc-feat t-${x.cat}" href="${u(x.path)}"><span class="fun-art">${ART[x.id]}</span><span class="ff-body"><b>${esc(x.title)}</b></span><span class="ff-go">플레이 ›</span></a></li>`; }; // P2-83 그림 + 이름만
  const cabs = [
    { k: "play", name: "게임", href: PLAY.path, tools: [...new Set([...LONG_GAMES, ...HOME_GAMES])].map((id) => toolById[id]).sort(byKoName) }, // P2-83 「오래 즐기는 게임」 큰 카드 띠는 게임 서랍과 겹쳐서 삭제, 긴 게임을 서랍 맨 위로 // P2-77b 원래 홈처럼 게임 서랍에 전부(장편 포함)
    ...PLAY_CATS.map((k) => ({ k, name: UCATS[k].name, href: `/${k}/`, tools: utilsIn(k) })),
  ];
  return `
<section class="hero hero-tools hero-play">
  <div class="hero-text">
    <h1>심심할 때, <br>설치 없이 한 판</h1>
    <p class="lead">게임, 운세, 투자 연습까지 가입 없이 바로 해요.</p>
  </div>
  <div class="hero-side">${PLAY_BANNER()}${searchForm("", "무엇을 할까요?")}</div>
</section>
<script type="application/json" id="tool-index">${JSON.stringify(PLAY_SEARCH).replace(/</g, String.fromCharCode(92) + "u003c")}</script>

<section class="toolbox" aria-labelledby="toolbox-h">
  <h2 id="toolbox-h" class="sr">모두 보기</h2>
  <div class="cabinet">${cabs.map((c) => `<div class="cab cab-big" id="cab-${c.k}">${drawerHtml({ tone: c.k, name: c.name, href: c.href, tools: c.tools, tag: "h3" })}</div>`).join("")}</div>
</section>
${MORE}<section class="prose home-about-text"><h2>${esc(cfg.playName)}은 이런 곳이에요</h2>${introHtml(PLAY_ABOUT)}<h2>하나씩 보면</h2><ul>${PLAY_ITEMS.map((x) => `<li><a href="${u(x.path)}">${esc(x.title)}</a>: ${esc(x.hook)}</li>`).join("")}</ul><h2>한 판 길이로 고르기</h2><ul>${Object.entries(PLAY_TIME).map(([id, tm]) => `<li><a href="${u(toolById[id].path)}">${esc(toolById[id].title)}</a>: ${esc(tm)}</li>`).join("")}</ul><p>점심시간에는 ${esc(toolById.examcat.title)}처럼 짧은 게임이 맞고, 퇴근 뒤에 길게 하고 싶으면 펭귄 RPG를 골라 보세요.</p></section>
${adSlot("play-home")}`;
};

// 펭귄 오락실 허브 — 같은 서랍 시스템으로 「오늘 / 테스트 / 게임」 3구역. 기존 주소는 그대로
// P2-49 오락실 = 게임만. 운세·사주·테스트·사다리는 툴 「운세·재미」(/fun/)로 옮기고 허브에는 안내 한 줄만 남김
const ZONES = [
  { tone: "story", name: "게임", sub: "한 판이면 끝나는 짧은 게임", ids: ["rpg", "hell", "examcat", "mines", "hellchosun", "life", "stack", "reaction"] }, // P2-60 지뢰찾기는 특집 카드 2개 바로 다음(작은 타일 첫 칸)
]; // P2-61 「같이」(랜덤7942) 구역 삭제: 랜덤7942는 오락실에서 떼어 홈 「랜덤채팅」 단독 서랍으로(대표님 지시)
{
  const items = [["홈", "/"], [PLAY.name, PLAY.path]];
  const extra = {
    게임: `<details class="drawer-extra"><summary>Life Game 엔딩 5가지</summary><div class="chips">${LIFE_KEYS.map((k) => `<a class="chip" href="${u(`/story/life/${LIFE_SLUG[k]}/`)}">${esc(guides.lifeTypes[k].name)}</a>`).join("")}</div></details>`,
  };
  const pool = ZONES.flatMap((z) => z.ids);
  const body = `${crumbHtml(items)}
<header class="page-head play-head">
  <h1>${esc(PLAY.name)}</h1>
  <div class="hero-actions"><button class="btn" type="button" data-act="draw">아무거나 한 판</button></div>
  <ul hidden data-draw-pool>${pool.map((id) => `<li><a href="${u(toolById[id].path)}">${esc(toolById[id].title)}</a></li>`).join("")}</ul>
</header>
${(() => {
  // ZONES는 그대로 두고(다른 작업자가 게임 id를 추가함) 화면 배치만 새로: 게임 구역의 앞 2개는 특집 카드
  const z = Object.fromEntries(ZONES.map((x) => [x.name, x]));
  const games = z["게임"].ids, feat = games.slice(0, 2), mini = games.slice(2);
  const tile = (id) => funTile(id);
  const featCard = (id) => { const x = toolById[id]; return `<li class="has-fav">${favBtn(x, "fav-tile")}<a class="arc-feat t-${x.cat}" href="${u(x.path)}"><span class="fun-art">${ART[x.id]}</span><span class="ff-body"><b>${esc(x.title)}</b></span><span class="ff-go">플레이 ›</span></a></li>`; };
  return `<section class="arcade" aria-label="${esc(PLAY.name)} 콘텐츠">
  <div class="arc-sec"><h2 class="arc-h">게임</h2>
    <ul class="arc-feats">${feat.map(featCard).join("")}</ul>
    <ul class="fun-grid arc-grid">${mini.map(tile).join("")}</ul>${extra["게임"]}</div>
  <p class="arc-moved"><a href="${u("/fun/")}">운세·재미 보기 ›</a></p>
</section>`; // P2-61 랜덤7942 「같이」 배너 삭제
})()}
${MORE}<section class="prose"><h2>이렇게 즐겨 보세요</h2><p>점심시간이 넉넉하면 펭귄 RPG(약 1시간)나 헬조선에서 살아남기(한 판 15~30분)가 좋아요. RPG는 자동 저장이라 끊어서 해도 되거든요. 커피 한 잔 마실 틈이라면 한 판 3분인 커닝냥이나 지뢰찾기 정도가 맞고요. 기록은 이 기기의 브라우저에만 남아요. 순위표에 이름을 올릴 때만 닉네임과 점수가 저장돼요.</p></section>
${adSlot("play")}`;
  write(PLAY.path, layout({ title: `${PLAY.name} — 무료 RPG·생존 게임·짧은 게임`, wide: true, scripts: ["home.js"], desc: `${PLAY.desc} 가입 없이 브라우저에서 바로 한 판.`, path: PLAY.path, body, noindex: SPLIT /* P2-77 분리 후에는 오락실 첫 화면(/)이 같은 역할 → 색인 제외 */, jsonld: [crumbs(items)] }));
}

// 카테고리 페이지
// P2-49 me·luck 하위 칩은 「운세·재미」(/fun/) 페이지로 옮김(FUN_EXTRA)
const FUN_EXTRA = () => `<section class="cat-block"><div class="cat-head"><h2>띠별 성격</h2></div><div class="chips">${TTI_KEYS.map((k) => `<a class="chip" href="${u(FUN_PATH.tti(k))}">${TTI_EMOJI[k]} ${esc(tti[k].name)}</a>`).join("")}</div></section>
<section class="cat-block"><div class="cat-head"><h2>별자리별 성향</h2></div><div class="chips">${ZODIAC_KEYS.map((k) => `<a class="chip" href="${u(FUN_PATH.zodiac(k))}">${zodiac[k].symbol} ${esc(zodiac[k].name)}</a>`).join("")}</div></section>
<section class="cat-block"><div class="cat-head"><h2>16유형 해설</h2></div><div class="chips">${TYPE_KEYS.map((k) => `<a class="chip" href="${u(FUN_PATH.type(k))}">${esc(personality[k].name)}</a>`).join("")}</div></section>
<section class="cat-block"><div class="cat-head"><h2>띠별 오늘의 운세 바로가기</h2></div><div class="chips">${TTI_KEYS.map((k) => `<a class="chip" href="${u(`${FUN_PATH.today}#${k}`)}">${TTI_EMOJI[k]} ${esc(tti[k].name)}</a>`).join("")}</div></section>`;
const CAT_EXTRA = {
  story: () => `<section class="cat-block"><div class="cat-head"><h2>Life Game 엔딩 5가지</h2></div><div class="chips">${LIFE_KEYS.map((k) => `<a class="chip" href="${u(`/story/life/${LIFE_SLUG[k]}/`)}">${esc(guides.lifeTypes[k].name)}</a>`).join("")}</div></section>`,
  arcade: () => "",
};
for (const [k, c] of Object.entries(CATS)) {
  const list = TOOLS.filter((x) => x.cat === k);
  const items = [["홈", "/"], [c.name, `/${k}/`]];
  const body = `${crumbHtml(items)}
<header class="page-head"><h1>${esc(c.name)}</h1></header>
<div class="drawers drawers-1">${drawerHtml({ tone: k, name: c.name, tools: list })}</div>
${CAT_EXTRA[k]()}
${recoRows(GAMES.filter((x) => x.cat !== k).map((x) => x.id), "오락실의 다른 게임")}`;
  write(`/${k}/`, layout({ title: c.name, desc: `${c.name} — ${c.desc} ${list.map((x) => x.title).join(", ")}`, path: `/${k}/`, body, noindex: true /* P2-77 게임 목록만 있는 얇은 분류 쪽(1,000자 미만): 색인 제외, 링크는 따라감 */, jsonld: [crumbs(items)] }));
}

// ① 생일로 보는 나
{
  const years = [];
  for (let y = new Date().getFullYear(); y >= 1930; y--) years.push(y);
  const html = `
<form class="form" id="birthday-form" autocomplete="off">
  <fieldset class="row3">
    <legend>생년월일 (양력)</legend>
    <label><span class="sr">년</span><select name="y" required><option value="">년</option>${years.map((y) => `<option${y === 2000 ? " " : ""}>${y}</option>`).join("")}</select></label>
    <label><span class="sr">월</span><select name="m" required><option value="">월</option>${Array.from({ length: 12 }, (_, i) => `<option>${i + 1}</option>`).join("")}</select></label>
    <label><span class="sr">일</span><select name="d" required><option value="">일</option>${Array.from({ length: 31 }, (_, i) => `<option>${i + 1}</option>`).join("")}</select></label>
  </fieldset>
  <button class="btn big" type="submit">나 알아보기</button>
  <p class="hint">생년월일은 이 브라우저 안에서만 계산해요. 저장하거나 서버로 보내지 않아요.</p>
</form>
<div class="result" id="birthday-result" hidden aria-live="polite"></div>`;
  toolPage(toolById.birthday, html, {
    scripts: ["birthday.js"],
    dataJson: {
      tti: Object.fromEntries(TTI_KEYS.map((k) => [k, { name: tti[k].name, hanja: tti[k].hanja, summary: fill(tti[k].summary), emoji: TTI_EMOJI[k] }])),
      zodiac: Object.fromEntries(ZODIAC_KEYS.map((k) => [k, { name: zodiac[k].name, symbol: zodiac[k].symbol, dates: zodiac[k].dates, element: zodiac[k].element, summary: fill(zodiac[k].summary) }])),
    },
  });
}

// ② 오늘의 띠별 운세 — 빌드 시점(한국 시간) 운세를 미리 그려 두고, 브라우저에서 날짜가 바뀌었으면 다시 그림. 매일 자정 GitHub Actions가 다시 빌드.
{
  const years = [];
  for (let y = new Date().getFullYear(); y >= 1930; y--) years.push(y);
  const html = `
<form class="today-find" id="today-find" autocomplete="off">
  <label><span class="sr">출생 연도</span><select name="y" required><option value="">출생 연도로 내 띠 찾기</option>${years.map((y) => `<option>${y}</option>`).join("")}</select></label>
  <button class="btn" type="submit">내 띠로 이동</button>
</form>
<p class="hint">1월~2월 초에 태어났다면 앞 해의 띠일 수 있어요. 띠는 입춘을 기준으로 바뀌어요.</p>
<p class="hint"><a href="${u(toolById.fortune2027.path)}">2027 신년운세 12띠 보기 ›</a></p>
<div id="today" aria-live="polite">${renderDay(kstDate())}</div>
<div class="share"><button type="button" class="btn" data-act="threads">오늘의 운세 이미지 저장</button></div>
${shareBar({ title: "오늘의 띠별 운세", text: "매일 자정에 바뀌는 12띠 오늘의 운세", path: toolById.today.path })}
<script type="module" src="${u("/assets/today.js")}?v=${BUILD_V}"></script>`;
  toolPage(toolById.today, html);
}

// 띠별 성격 페이지
TTI_KEYS.forEach((k) => {
  const d = tti[k];
  const p = FUN_PATH.tti(k);
  const items = [["홈", "/"], ["운세·재미", "/fun/"], [`${d.name} 성격`, p]];
  const len = textLen(d.personality);
  const born = d.years.filter((y) => y >= 1936 && y <= 2031);
  const body = `${crumbHtml(items)}
<article class="result-page">
  <header class="page-head"><h1>${esc(d.name)} 성격과 특징</h1><p class="lead">${t(d.summary)}</p></header>
  ${shareBar({ title: `${d.name} 성격`, text: fill(d.summary), path: p })}
  ${recoHtml(["birthday", "today", "personality"])}
  ${MORE}
  <section class="prose">${blocks(d.personality, "h2")}
  <h2>${esc(d.name)} 출생연도</h2><p>${born.map((y) => `${y}년`).join(" · ")}생 (입춘 기준)</p>
  <p><a href="${u(`${FUN_PATH.today}#${k}`)}">${esc(d.name)} 오늘의 운세 보기</a></p>
  <p><a href="${u(F27_PATH(k))}">2027 ${esc(d.name)} 신년운세 보기</a></p></section>
  <div class="chips">${TTI_KEYS.filter((x) => x !== k).map((x) => `<a class="chip" href="${u(FUN_PATH.tti(x))}">${esc(tti[x].name)}</a>`).join("")}</div>
</article>`;
  write(p, layout({ title: `${d.name} 성격과 특징`, desc: `${d.name} 성격: ${fill(d.summary)} ${d.name} 출생연도와 오늘의 운세도 같이 볼 수 있어요.`, path: p, body, ogType: "article", noindex: true /* P2-75 틀로 찍은 해설 12쪽: 색인 제외(페이지·링크는 그대로, follow) */, jsonld: [crumbs(items)] }));
});

// ---------- P2-86 2027 신년운세: 허브(/fun/fortune-2027/) + 띠별 12쪽 ----------
// 원고: content/tti.mjs fortune2027(띠별 summary·sections·행운의 색·숫자), content/guides.mjs fortune2027(허브 intro·guide·faq). 글은 그대로 씀
// 허브: 출생 연도 → 그해 띠 쪽으로(입춘 전 1~2월생은 앞 해 띠 안내 한 줄) + 12띠 카드 4×3 → 「자세히 보기」(intro·guide·FAQ, FAQPage)
// 띠 쪽: 읽으러 오는 글이라 접지 않음. 다른 11띠 한 줄 + 허브·띠 성격·오늘의 운세 링크
{
  const years = [];
  for (let y = new Date().getFullYear() + 1; y >= 1930; y--) years.push(y);
  const ttiOfYear = (y) => TTI_KEYS[(((y - 4) % 12) + 12) % 12];
  const html = `
<form class="today-find f27-find" id="f27-find" autocomplete="off" data-keys="${TTI_KEYS.join(",")}" data-names="${TTI_KEYS.map((k) => esc(tti[k].name)).join(",")}" data-base="${esc(u("/fun/fortune-2027/"))}">
  <label><span class="sr">출생 연도</span><select name="y" required><option value="">출생 연도로 내 띠 찾기</option>${years.map((y) => `<option value="${y}">${y}년생 · ${esc(tti[ttiOfYear(y)].name)}</option>`).join("")}</select></label>
  <button class="btn" type="submit">내 띠 운세 보기</button>
</form>
<p class="hint f27-note" aria-live="polite">1월~2월 초(입춘 전)에 태어났다면 앞 해의 띠 운세를 보세요.</p>
<ul class="f27-grid" aria-label="12띠 2027 운세">${TTI_KEYS.map((k) => `<li><a href="${u(F27_PATH(k))}"><span class="stamp-hanja" aria-hidden="true">${esc(tti[k].hanja)}</span><b>${esc(tti[k].name)}</b></a></li>`).join("")}</ul>`;
  toolPage(toolById.fortune2027, html, { scripts: ["fortune2027.js"] });
  TTI_KEYS.forEach((k, i) => {
    const d = tti[k], f = d.fortune2027, p = F27_PATH(k);
    if (!f || !f.sections || !f.sections.length) throw new Error(`tti.${k}.fortune2027 없음`);
    const items = [["홈", "/"], ["운세·재미", "/fun/"], ["2027 신년운세", toolById.fortune2027.path], [d.name, p]];
    const born = d.years.filter((y) => y >= 1936 && y <= 2027);
    const prevName = tti[TTI_KEYS[(i + 11) % 12]].name;
    const body = `${crumbHtml(items)}
<article class="result-page f27-page">
  <header class="page-head"><h1>2027 ${esc(d.name)} 운세</h1><p class="lead">${t(f.summary)}</p></header>
  <section class="prose">${f.sections.map((x) => `<h2>${t(x.h)}</h2>${fill(x.p).split(/\n+/).map((q) => `<p>${esc(q)}</p>`).join("")}`).join("")}
  ${f.luckyColor || f.luckyNumber != null ? `<p class="f27-lucky">2027년 ${esc(d.name)} 행운의 색 <b>${esc(f.luckyColor || "")}</b>${f.luckyNumber != null ? ` · 숫자 <b>${esc(String(f.luckyNumber))}</b>` : ""}</p>` : ""}
  <h2>${esc(d.name)} 출생연도</h2><p>${born.map((y) => `${y}년`).join(" · ")}생이 ${esc(d.name)}예요(입춘 기준). 1월~2월 초에 태어났다면 앞 해 띠인 ${esc(prevName)}일 수 있어요.</p></section>
  <nav class="f27-links" aria-label="함께 보기"><a href="${u(toolById.fortune2027.path)}">2027 신년운세 12띠</a><a href="${u(FUN_PATH.tti(k))}">${esc(d.name)} 성격과 특징</a><a href="${u(`${FUN_PATH.today}#${k}`)}">${esc(d.name)} 오늘의 운세</a></nav>
  <nav class="chips f27-others" aria-label="다른 띠 2027 운세">${TTI_KEYS.filter((x) => x !== k).map((x) => `<a class="chip" href="${u(F27_PATH(x))}">${esc(tti[x].name)}</a>`).join("")}</nav>
  ${adSlot("f27-bottom")}
</article>`;
    write(p, layout({ title: `2027 ${d.name} 운세 — 정미년 ${d.name} 신년운세`, desc: fitDesc(`2027년 정미년 ${d.name} 신년운세: ${fill(f.summary)}.`, `${f.sections.map((x) => fill(x.h)).join(", ")}까지 정리했어요.`), path: p, body, ogType: "article", jsonld: [crumbs(items)] }));
  });
}

// 별자리 페이지
ZODIAC_KEYS.forEach((k, i) => {
  const d = zodiac[k];
  const p = FUN_PATH.zodiac(k);
  const items = [["홈", "/"], ["운세·재미", "/fun/"], [`${d.name}`, p]];
  const len = textLen(d.body);
  const same = ZODIAC_KEYS.filter((x) => x !== k && zodiac[x].element === d.element);
  const body = `${crumbHtml(items)}
<article class="result-page">
  <header class="page-head"><h1>${esc(d.name)} 성격과 특징</h1><p class="lead">${t(d.summary)}</p></header>
  <div class="result-card" data-card-title="나의 별자리" data-card-main="${esc(d.name)}" data-card-sub="${t(d.summary)}">
    <div class="rc-emoji">${d.symbol}</div><div class="rc-main">${esc(d.name)} <small>${esc(d.en)}</small></div><p>${t(d.summary)}</p>
    <dl class="rc-meta"><div><dt>기간</dt><dd>${esc(d.dates)}</dd></div><div><dt>원소</dt><dd>${esc(d.element)}</dd></div></dl>
    <div class="tags">${(d.keywords || []).map((x) => `<span>#${t(x)}</span>`).join("")}</div>
  </div>
  ${shareBar({ title: `${d.name} 성격`, text: fill(d.summary), path: p })}
  ${recoHtml(["birthday", "namematch", "personality"])}
  ${MORE}
  <section class="prose">${blocks(d.body, "h2")}
  <h2>같은 「${esc(d.element)}」 원소의 별자리</h2><p>${same.map((x) => `<a href="${u(FUN_PATH.zodiac(x))}">${esc(zodiac[x].name)}</a>`).join(", ")}는 ${esc(d.name)}와 같은 원소로 묶여요. 별자리 경계 날짜는 해마다 하루쯤 달라질 수 있어요.</p></section>
  <div class="chips">${ZODIAC_KEYS.filter((x) => x !== k).map((x) => `<a class="chip" href="${u(FUN_PATH.zodiac(x))}">${esc(zodiac[x].name)}</a>`).join("")}</div>
</article>`;
  write(p, layout({ title: `${d.name} 성격과 특징 (${d.dates})`, desc: `${d.name}(${d.dates}) 성격: ${fill(d.summary)}`, path: p, body, ogType: "article", noindex: true /* P2-75 별자리 12쪽 색인 제외 */, jsonld: [crumbs(items)] }));
});

// ③ 16유형 테스트 + 16 결과 페이지
{
  const html = `
<div id="quiz" class="quiz">
  <div class="quiz-start">
    <p>총 <strong>${questions.length}문항</strong>, 2~3분이면 끝나요. 오래 고민하지 말고 평소 모습에 가까운 쪽을 고르세요.</p>
    <button class="btn big" type="button" data-act="start">테스트 시작하기</button>
  </div>
</div>`;
  const typeGrid = `<section class="prose"><h2>16가지 유형 둘러보기</h2></section><div class="chips">${TYPE_KEYS.map((k) => `<a class="chip" href="${u(FUN_PATH.type(k))}">${k} · ${esc(personality[k].name)}</a>`).join("")}</div>`;
  toolPage(toolById.personality, html, { scripts: ["personality.js"], extraBelow: typeGrid, dataJson: { questions } });

  const AXES = { E: "외향", I: "내향", S: "감각", N: "직관", T: "사고", F: "감정", J: "판단", P: "인식" };
  TYPE_KEYS.forEach((k) => {
    const d = personality[k];
    const p = FUN_PATH.type(k);
    const items = [["홈", "/"], ["운세·재미", "/fun/"], ["16유형 성격 테스트", toolById.personality.path], [d.name, p]];
    const len = textLen(d.body) + [...d.strengths, ...d.cautions, d.match?.note || ""].join(" ").length;
    if (len < 800) warnings.push(`${p} 본문 ${len}자 (<800, noindex)`);
    const g = d.match?.good;
    const body = `${crumbHtml(items)}
<article class="result-page">
  <header class="page-head"><h1>${esc(d.name)} (${k})</h1><p class="lead">${t(d.summary)}</p></header>
  <div class="result-card" data-card-title="나의 16유형" data-card-main="${esc(d.name)}" data-card-sub="${k} · ${t(d.summary)}">
    <div class="rc-emoji">${ART.personality}</div><div class="rc-main">${esc(d.name)}</div><div class="rc-code">${k} · ${k.split("").map((c) => AXES[c]).join("·")}</div>
    <p>${t(d.summary)}</p>
    <div id="my-axes" class="axes" hidden></div>
    <div class="tags">${(d.keywords || []).map((x) => `<span>#${t(x)}</span>`).join("")}</div>
  </div>
  ${shareBar({ title: `나의 16유형: ${d.name}`, text: fill(d.summary), path: p })}
  <p class="center"><a class="btn ghost" href="${u(toolById.personality.path)}">테스트 다시 하기</a></p>
  ${recoHtml(["birthday", "namematch", "reaction"])}
  ${adSlot("mid")}
  ${MORE}
  <section class="prose">${blocks(d.body, "h2")}
  <div class="two-col"><div><h2>이런 점이 빛나요</h2><ul>${d.strengths.map((x) => `<li>${t(x)}</li>`).join("")}</ul></div><div><h2>이런 점은 챙겨 보세요</h2><ul>${d.cautions.map((x) => `<li>${t(x)}</li>`).join("")}</ul></div></div>
  ${g && personality[g] ? `<h2>잘 통한다고 알려진 유형</h2><p><a href="${u(FUN_PATH.type(g))}">${esc(personality[g].name)} (${g})</a> — ${t(d.match.note)}</p>` : ""}
  </section>
  <div class="chips">${TYPE_KEYS.filter((x) => x !== k).map((x) => `<a class="chip" href="${u(FUN_PATH.type(x))}">${x} · ${esc(personality[x].name)}</a>`).join("")}</div>
  <p class="legal">이 테스트는 칼 융의 심리 유형론에서 출발한 대중적인 4축 모델을 참고해 ${esc(cfg.siteName)}가 자체 제작한 간이 테스트입니다. 공식 성격유형 검사가 아니며, 해당 검사의 상표 권리자 및 국내 판권사와 관련이 없습니다.</p>
</article>`;
    write(p, layout({ title: `${d.name}(${k}) 성격 특징·장단점`, desc: `16유형 ${k} ${d.name}: ${fill(d.summary)} 일할 때와 사람 사이에서 어떤 모습인지, 스트레스를 받으면 어떤지 적었어요.`, path: p, body, scripts: ["personality-result.js"], ogType: "article", noindex: true /* P2-75 16유형 해설 16쪽 색인 제외 */, jsonld: [crumbs(items)] }));
  });
}

// ④ 이름 궁합
{
  const html = `
<form class="form" id="name-form" autocomplete="off">
  <div class="row2">
    <label>나의 이름<input name="a" maxlength="5" placeholder="예: 김하늘" required inputmode="text"></label>
    <label>상대 이름<input name="b" maxlength="5" placeholder="예: 이바다" required inputmode="text"></label>
  </div>
  <details class="opt"><summary>생일도 넣어 별자리 조합 보기 (선택)</summary>
    <div class="row2">
      <label>나의 생일<input name="ad" type="text" placeholder="예: 0315" maxlength="4" inputmode="numeric" pattern="[0-9]{4}"></label>
      <label>상대 생일<input name="bd" type="text" placeholder="예: 1102" maxlength="4" inputmode="numeric" pattern="[0-9]{4}"></label>
    </div>
  </details>
  <button class="btn big" type="submit">궁합 보기</button>
  <p class="hint">이름은 완성된 한글 1~5글자로 넣어 주세요. 계산은 이 브라우저 안에서만 하고, 저장하거나 보내지 않아요.</p>
</form>
<div class="result" id="name-result" hidden aria-live="polite"></div>`;
  toolPage(toolById.namematch, html, {
    scripts: ["namematch.js"],
    dataJson: { bands: guides.namematchBands.map((b) => ({ ...b, title: fill(b.title), text: fill(b.text) })), elements: guides.elementMatch },
  });
}

// 블록 쌓기 게임 (P2-20, 랜덤7942 대기 화면 게임 이식. Firebase 없음, 최고 기록만 이 기기에)
{
  const html = `
<div class="stack-wrap">
  <div id="stack-stage" class="stack-stage" tabindex="0" role="application" aria-label="블록 쌓기 게임 화면. 탭하거나 Space를 눌러 블록을 멈추세요" data-state="ready">
    <canvas id="stack-canvas"></canvas>
    <div id="stack-score" class="stack-score" aria-live="polite">0</div>
    <div id="stack-pop" class="stack-pop" aria-hidden="true"></div>
    <div id="stack-overlay" class="stack-overlay"></div>
  </div>
</div>
<p class="hint">PC는 클릭이나 Space, 휴대폰은 화면을 탭하세요. 최고 기록은 이 기기의 브라우저에 남고, TOP10에 들어 「순위에 올리기」를 고른 경우에만 닉네임과 점수가 순위표로 전송돼요.</p>
<p class="hint">랜덤7942의 대기 화면에서 하던 그 블록 쌓기와 같은 게임이에요. <a href="${FAMILY.url}" target="_blank" rel="noopener">랜덤7942 · 익명 브레인스토밍 ↗<span class="sr"> (새 창, 외부 사이트)</span></a></p>`;
  toolPage(toolById.stack, html, { scripts: ["rank.js", "stack.js"], extraBelow: `<section class="rank-page" data-rank-game="stack" aria-label="순위표"></section>` });
}

// ⑤ 반응속도 + 4 결과 페이지
{
  const html = `
<div id="rt" class="rt" role="button" tabindex="0" aria-live="polite">
  <div class="rt-inner"><strong>여기를 눌러 시작</strong><span>빨간 화면이 초록색으로 바뀌는 순간 최대한 빨리 터치하세요. 총 5번 측정해요.</span></div>
</div>
<div class="rt-progress" id="rt-progress" aria-hidden="true"></div>
<div class="result" id="rt-result" hidden aria-live="polite"></div>
<p class="hint">결과는 기기와 화면, 입력 방식에 따라 수십 ms까지 달라질 수 있어요. 기록끼리 비교하려면 같은 기기로 하세요.</p>`;
  toolPage(toolById.reaction, html, { scripts: ["rank.js", "reaction.js"], extraBelow: `<section class="rank-page" data-rank-game="reaction" aria-label="순위표"></section>` });


}

// P2-44 사다리타기 · 돌림판 · 제비뽑기 (src/assets/draw.js). 결과는 추첨 번호(시드) 하나로 정해지고 주소 # 뒤에 담김
{
  const html = `
<div class="dr" id="dr">
  <p class="dr-from-link" id="dr-from-link" hidden>공유받은 링크로 열었어요. 추첨 번호 <b></b>로 만든 결과를 그대로 다시 볼 수 있어요.</p>
  <div class="dr-presets" role="group" aria-label="빠른 시작"><span class="hint">빠른 시작</span>${[["coffee", "커피 내기"], ["lunch", "점심 메뉴"], ["clean", "청소 당번"], ["order", "발표 순서"]].map(([k, n]) => `<button type="button" class="chip" data-preset="${k}">${n}</button>`).join("")}</div>
  <div class="row2 dr-inputs">
    <label for="dr-p">참가자 <small>한 줄에 하나 · 최대 12명</small><textarea id="dr-p" rows="5" autocomplete="off" spellcheck="false" placeholder="민수&#10;지영&#10;현우"></textarea></label>
    <label for="dr-r">결과 항목 <small>한 줄에 하나 · 최대 12개</small><textarea id="dr-r" rows="5" autocomplete="off" spellcheck="false" placeholder="커피 쏘기&#10;통과"></textarea></label>
  </div>
  <p class="hint dr-note" id="dr-note" aria-live="polite"></p>
  <div class="dr-seedrow"><span>추첨 번호 <b id="dr-seed"></b></span><button type="button" class="btn ghost" data-dr="reseed">새로 섞기</button></div>
  <div class="tabs dr-tabs" role="tablist" aria-label="뽑는 방법">
    <button type="button" role="tab" id="dr-tab-ladder" data-mode="ladder" aria-controls="dr-ladder" aria-selected="true">사다리</button>
    <button type="button" role="tab" id="dr-tab-wheel" data-mode="wheel" aria-controls="dr-wheel" aria-selected="false" tabindex="-1">돌림판</button>
    <button type="button" role="tab" id="dr-tab-cards" data-mode="cards" aria-controls="dr-cards" aria-selected="false" tabindex="-1">제비뽑기</button>
  </div>
  <section class="dr-panel" id="dr-ladder" role="tabpanel" aria-labelledby="dr-tab-ladder">
    <div class="dr-scroll"><div class="dr-ladder"><div class="dr-names"></div><canvas id="dr-ladder-cv" aria-label="사다리 그림" role="img"></canvas><div class="dr-ends"></div></div></div>
    <div class="dr-btns"><button type="button" class="btn big" data-dr="all">전체 공개</button><span class="hint">이름을 누르면 한 명씩 열려요.</span></div>
  </section>
  <section class="dr-panel" id="dr-wheel" role="tabpanel" aria-labelledby="dr-tab-wheel" hidden>
    <fieldset class="seg dr-wsrc"><legend>돌림판 칸</legend><label><input type="radio" name="dr-w" value="r"><span>결과 항목</span></label><label><input type="radio" name="dr-w" value="p"><span>참가자 이름</span></label></fieldset>
    <div class="dr-wheel-box"><span class="dr-pin" aria-hidden="true"></span><canvas id="dr-wheel-cv" aria-label="돌림판" role="img"></canvas></div>
    <button type="button" class="btn big dr-spin" id="dr-spin">길게 누를수록 세게 돌려요</button>
    <div class="dr-gauge" aria-hidden="true"><i></i></div>
  </section>
  <section class="dr-panel" id="dr-cards" role="tabpanel" aria-labelledby="dr-tab-cards" hidden>
    <div class="dr-cards"></div>
    <div class="dr-btns"><button type="button" class="btn big" data-dr="flipall">모두 뒤집기</button><span class="hint">카드를 누르면 한 장씩 뒤집혀요.</span></div>
  </section>
  <div class="dr-result" id="dr-result" aria-live="polite"></div>
  <div class="tk-acts dr-share"><button type="button" class="btn ghost" data-dr="link">공정성 링크 복사</button><button type="button" class="btn ghost" data-dr="image">결과 이미지 저장</button></div>
  <p class="hint" id="dr-link-note" aria-live="polite"></p>
  <p class="safe">입력한 이름과 항목은 저장하거나 서버로 보내지 않아요. 공정성 링크에는 이름과 항목이 들어가니, 실명 대신 별명을 써도 돼요.</p>
</div>`;
  toolPage(toolById.draw, html, { scripts: ["draw.js"] });
}

// P2-60 지뢰찾기 (/arcade/minesweeper/). 규칙은 src/assets/mines-core.js 한 파일(화면 mines.js와 scripts/mines-test.mjs가 같이 씀).
// 빌드 때마다 규칙 자동 시험(첫 클릭 안전 1,000판·지뢰 수·자동 펼침·코드·승리 판정)을 돌리고, 하나라도 틀리면 빌드를 멈춤
{
  const { run } = await import("./scripts/mines-test.mjs");
  const r = run();
  if (r.fails.length) throw new Error("P2-60 지뢰찾기 규칙 시험 실패 (src/assets/mines-core.js):\n  " + r.fails.join("\n  "));
  const LV = [["beginner", "초급", "9×9 · 지뢰 10"], ["intermediate", "중급", "16×16 · 지뢰 40"], ["expert", "고급", "16×30 · 지뢰 99"], ["custom", "사용자 지정", "가로·세로·지뢰"]];
  const html = `
<div class="mn" id="mn" data-state="ready">
  <div class="mn-levels" role="group" aria-label="난이도">${LV.map(([k, n, d]) => `<button type="button" data-lv="${k}" aria-pressed="${k === "beginner"}"><b>${n}</b><small>${d}</small></button>`).join("")}</div>
  <form class="mn-custom" hidden>
    <label>가로<input name="w" type="number" inputmode="numeric" min="5" max="30" value="20"></label>
    <label>세로<input name="h" type="number" inputmode="numeric" min="5" max="30" value="20"></label>
    <label>지뢰<input name="n" type="number" inputmode="numeric" min="1" max="891" value="60"></label>
    <button class="btn" type="submit">이 판으로 시작</button>
    <p class="hint">가로·세로는 5~30칸, 지뢰는 1개부터 가로×세로−9개(지금 <b>391</b>개)까지예요. 첫 칸과 주변 8칸은 비워 둬야 해서 9칸을 빼요.</p>
  </form>
  <div class="mn-bar">
    <span class="mn-stat" title="남은 지뢰(지뢰 수 − 꽂은 깃발 수)"><i data-icon="flag"></i><span class="sr">남은 지뢰</span><b id="mn-left">10</b></span>
    <button class="btn mn-newgame" type="button" data-act="new">새 판</button>
    <span class="mn-stat" title="걸린 시간(초)"><i data-icon="clock"></i><span class="sr">걸린 시간(초)</span><b id="mn-time" role="timer">0</b></span>
  </div>
  <div class="mn-tools">
    <button class="mn-mode" type="button" data-act="mode" aria-pressed="false" aria-label="누르면 깃발 꽂기 모드"><span class="mn-m-open">열기</span><span class="mn-m-flag"><i data-icon="flag"></i>깃발</span></button>
    <span class="mn-zoom" role="group" aria-label="판 크기"><button type="button" data-act="zoom-out" aria-label="축소">−</button><button type="button" data-act="fit" aria-pressed="true">맞춤</button><button type="button" data-act="zoom-in" aria-label="확대">+</button></span>
  </div>
  <div class="mn-stage">
    <div class="mn-result" id="mn-result" hidden aria-live="polite"></div>
    <p class="mn-toast" hidden role="status"></p>
    <div class="mn-scroll" id="mn-scroll"><div class="mn-board" id="mn-board" role="application" tabindex="0" aria-label="지뢰찾기 판"></div></div>
  </div>
  <p class="hint mn-help">PC: 왼쪽 클릭 열기, 오른쪽 클릭 깃발<br>휴대폰: 탭 열기, 길게 누르면 깃발</p>
  <section class="mn-best" aria-labelledby="mn-best-h"><h2 id="mn-best-h">내 최고 기록 <small>이 기기에만 저장</small></h2>
    <table><thead><tr><th scope="col">난이도</th><th scope="col">최고 기록</th><th scope="col">성공 / 판</th></tr></thead><tbody id="mn-best"></tbody></table>
    <button class="mn-reset" type="button" data-act="reset-best">기록 지우기</button>
  </section>
</div>
<noscript><p class="hint">지뢰찾기는 자바스크립트를 켜야 할 수 있어요.</p></noscript>`;
  toolPage(toolById.mines, html, { scripts: ["mines-core.js", "mines.js"] });
  console.log(`✔ P2-60 지뢰찾기: 규칙 자동 시험 ${Object.values(r.counts).reduce((a, c) => a + c, 0).toLocaleString("en-US")}건 통과(첫 클릭 안전 ${r.games.toLocaleString("en-US")}판 포함)`);
}

// P2-58 무료 타로 (/fun/tarot/). 카드 데이터·해석은 src/assets/tarot-data.js, 카드 그림(SVG 22장 + 뒷면)은 src/assets/tarot-art.js 한 벌
// (화면 tarot.js와 아래 검사가 같은 파일을 vm으로 씀). 결과 링크 # 뒤에는 질문 종류(q)와 카드 번호·방향(c)만 담음
// 빌드 때 22장 × 정·역 × (키워드 3 + 기본 해석 + 질문 4종: 오늘 하루·연애·재물·일·학업) 누락·중복, 그림 22장·뒷면을 검사하고 어긋나면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  for (const f of ["tarot-data.js", "tarot-art.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", f), "utf8"), ctx);
  const TD = ctx.TAROTDATA, TA = ctx.TAROTART;
  const errs = [], seen = new Map();
  const QKEYS = TD.QUESTIONS.map((q) => q.key).filter(Boolean);
  const sentences = (s) => (String(s).match(/[.?!](?=\s|$)/g) || []).length;
  if (TD.CARDS.length !== 22) errs.push(`카드 ${TD.CARDS.length}장(22장이어야 함)`);
  if (JSON.stringify(QKEYS) !== JSON.stringify(["day", "love", "money", "work"])) errs.push(`질문 종류 ${QKEYS.join(",")}`);
  if (TA.count !== 22) errs.push(`그림 ${TA.count}장(22장이어야 함)`);
  if (!/^<svg[^>]*>.*<\/svg>$/s.test(TA.back())) errs.push("뒷면 그림 없음");
  if (TD.TONE3.length !== 4 || !TD.SPREADS[1] || TD.SPREADS[3]?.pos.length !== 3) errs.push("스프레드·3장 분위기 문장 누락");
  let pieces = 0, chars = 0;
  TD.CARDS.forEach((c, i) => {
    const tag = `${i}번 ${c.name || "?"}`;
    if (c.n !== i || !c.name || !c.en) errs.push(`${tag}: 번호·이름 누락`);
    const svg = TA.card(i);
    if (!svg.startsWith("<svg") || !svg.includes(`>${c.name}</text>`) || !svg.includes(`>${TD.ROMAN[i]}</text>`)) errs.push(`${tag}: 그림 누락`);
    for (const dir of ["up", "rev"]) {
      const R = c[dir], dn = dir === "up" ? "정방향" : "역방향";
      if (!R) { errs.push(`${tag} ${dn}: 없음`); continue; }
      if (!Array.isArray(R.k) || R.k.length !== 3 || R.k.some((x) => !x || !String(x).trim()) || new Set(R.k).size !== 3) errs.push(`${tag} ${dn}: 키워드 3개가 아님`);
      if (!R.t || R.t.length < 40 || sentences(R.t) < 2) errs.push(`${tag} ${dn}: 기본 해석이 비었거나 짧음`);
      for (const [key, txt] of [["t", R.t], ...QKEYS.map((qk) => [qk, R[qk]])]) {
        if (key !== "t") { const n = sentences(txt); if (!txt || txt.trim().length < 12 || n < 1 || n > 2) errs.push(`${tag} ${dn} ${key}: 질문별 해석 누락 또는 1~2문장 아님`); }
        if (txt) {
          if (seen.has(txt)) errs.push(`${tag} ${dn} ${key}: ${seen.get(txt)}와 같은 문장`); else seen.set(txt, `${tag} ${dn} ${key}`);
          pieces++; chars += txt.length;
        }
      }
    }
  });
  if (errs.length) throw new Error("P2-58 타로 데이터 검사 실패 (src/assets/tarot-data.js · tarot-art.js):\n  " + errs.join("\n  "));
  const want = 22 * 2 * (1 + QKEYS.length);
  if (pieces !== want) throw new Error(`P2-58 타로 해석 ${pieces}개(${want}개여야 함)`);
  const Q = TD.QUESTIONS, radio = (name, v, label, on) => `<label><input type="radio" name="${name}" value="${v}"${on ? " checked" : ""}><span>${esc(label)}</span></label>`;
  const html = `
<div class="tr" id="tr">
  <p class="tr-from" id="tr-from" hidden>공유받은 타로 결과예요. 링크에 담긴 카드 그대로 풀이가 나와요. <button type="button" class="btn ghost" data-tr="restart">나도 뽑아 보기</button></p>
  <div class="tr-setup" id="tr-setup">
    <fieldset class="seg tr-q"><legend>1. 무엇이 궁금한가요?</legend>${Q.map((q, i) => radio("tr-q", q.id, q.name, i === 0)).join("")}</fieldset>
    <label class="tr-free" id="tr-free" hidden>내 질문 <small>(선택 · 40자까지 · 결과 링크에는 들어가지 않아요)</small><input id="tr-free-in" type="text" maxlength="40" placeholder="예: 이번 달에 이사해도 괜찮을까?" autocomplete="off"></label>
    <fieldset class="seg tr-s"><legend>2. 몇 장 뽑을까요?</legend>${radio("tr-s", "1", "1장 · 오늘의 카드", true)}${radio("tr-s", "3", "3장 · 과거·현재·미래", false)}</fieldset>
    <button type="button" class="btn big" id="tr-shuffle">카드 섞기</button>
    <p class="hint">카드는 누를 때마다 새로 섞어요. 같은 날 다시 뽑으면 다른 카드가 나올 수 있어요.</p>
  </div>
  <div class="tr-table" id="tr-table" hidden>
    <p class="tr-sum"><span id="tr-sum"></span> <button type="button" class="chip" data-tr="restart">질문 바꾸기</button></p>
    <p class="tr-guide" id="tr-guide" aria-live="polite"></p>
    <div class="tr-slots" id="tr-slots"></div>
    <div class="tr-btns"><button type="button" class="btn ghost" id="tr-flipall" hidden>모두 뒤집기</button></div>
    <div class="tr-pile" id="tr-pile" hidden aria-hidden="true"></div>
    <div class="tr-deck" id="tr-deck" hidden></div>
  </div>
  <div class="tr-result" id="tr-result" hidden aria-live="polite"></div>
  <div class="tr-btns tr-share" id="tr-share" hidden><button type="button" class="btn" data-tr="link">결과 링크 복사</button><button type="button" class="btn ghost" data-tr="image">결과 이미지 저장</button><button type="button" class="btn ghost" data-tr="again">같은 질문으로 다시 뽑기</button><button type="button" class="chip" data-tr="restart">처음부터</button></div>
  <p class="hint" id="tr-note" aria-live="polite"></p>
  <p class="safe">질문과 뽑은 카드는 저장하거나 서버로 보내지 않아요. 결과 링크에는 카드 번호·방향과 질문 종류만 담겨요.</p>
</div>`;
  const ROMAN = TD.ROMAN;
  const gallery = `<section class="prose tr-all" id="cards">
  <h2>타로 카드 22장의 뜻</h2>
  <p>여기 타로는 메이저 아르카나 22장만 써요. 카드 그림은 ${esc(cfg.siteName)}가 카드 이름의 뜻을 단순한 도형으로 옮겨 그렸고, 해석 글도 따로 썼어요. 아래에 카드마다 정방향·역방향 키워드를 세 개씩 적어 뒀어요.</p>
  <ul class="tr-grid">${TD.CARDS.map((c) => `<li><span class="tr-thumb" data-tarot-art="${c.n}"></span><div><b>${ROMAN[c.n]}. ${esc(c.name)}</b> <small>${esc(c.en)}</small><p><em class="up">정</em>${c.up.k.map(esc).join(" · ")}</p><p><em class="rv">역</em>${c.rev.k.map(esc).join(" · ")}</p><details><summary>해석 보기</summary><p><b>정방향</b> ${esc(c.up.t)}</p><p><b>역방향</b> ${esc(c.rev.t)}</p></details></div></li>`).join("")}<li class="tr-backli"><span class="tr-thumb" data-tarot-art="back"></span><div><b>카드 뒷면</b><p>위아래를 뒤집어도 같은 모양이라, 엎어 둔 상태에서는 정방향인지 역방향인지 알 수 없어요.</p></div></li></ul>
</section>`;
  toolPage(toolById.tarot, html, { scripts: ["tarot-data.js", "tarot-art.js", "tarot.js"], extraBelow: gallery });
  console.log(`✔ P2-58 타로: 카드 22장 + 뒷면, 해석 ${pieces}개(22장 × 정·역 × 기본+질문 ${QKEYS.length}종) 누락·중복 0, ${chars.toLocaleString("en-US")}자`);
}

// 인생 게임 장면·선택 검사 (어기면 빌드 실패) — P2-21 터닝포인트 구조
// 1) 모든 장면 키·배경·소품·효과가 있음 2) 터닝포인트 필수 8종 3) 엔딩 10종 이상 4) 배경 12종을 모두 씀
// 5) 모순 방지: 30세 이후 작은 사건에 배우자가 그려지면 married 조건 필수, 내 아이가 그려지면 kids 조건 필수, 터닝포인트와 겹치는 사건은 skip
function checkLife() {
  const ctx = { window: {} };
  ctx.NALGI = ctx.window.NALGI = {};
  vm.createContext(ctx);
  for (const f of ["pixel.js", "life-data.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", f), "utf8"), ctx, { filename: f });
  const { BG_KEYS, PROPS, FX } = ctx.NALGI.pixel, { SLOTS, SCENES, MILESTONES, NEEDS, TURNS, CRISES, ENDINGS, SMALL_AGES } = ctx.NALGI.lifeData;
  const err = [];
  const scene = (k, where) => {
    const s = SCENES[k];
    if (!s) return err.push(`${where}: 장면 ${k} 없음`);
    if (!BG_KEYS.includes(s.bg)) err.push(`${where}: 배경 ${s.bg} 없음`);
    [...(s.props || []), ...(s.back || [])].forEach(([p]) => PROPS[p] || err.push(`${where}: 소품 ${p} 없음`));
    (s.fx || []).forEach((p) => FX[p] || err.push(`${where}: 효과 ${p} 없음`));
    return s;
  };
  const NEED_KEYS = ["skip", "married", "kids", "employed", "edu", "job", "notJob", "notHome", "retired", "stranger"];
  let n = 0;
  SLOTS.forEach(([[lo, hi], list]) => list.forEach((e) => {
    n++;
    const s = scene(e[5], `${lo}~${hi}세 「${e[0]}」`), need = NEEDS[e[5]] || {};
    Object.keys(need).forEach((k) => NEED_KEYS.includes(k) || err.push(`${e[5]}: 모르는 조건 ${k}`));
    if (!s || need.skip) return;
    const roles = (s.with || []).map((w) => w[0]);
    if (lo >= 30 && roles.includes("lover") && need.married === undefined) err.push(`${e[5]}(${lo}세~): 배우자가 그려지는데 married 조건이 없음`);
    if ((roles.includes("kid") || roles.includes("child")) && lo >= 20 && !need.kids && !need.stranger) err.push(`${e[5]}: 내 아이가 그려지는데 kids 조건이 없음`);
  }));
  if (n !== 100) err.push(`작은 사건이 ${n}개 (100개여야 함)`);
  SMALL_AGES.forEach((a) => SLOTS.some(([[lo, hi]]) => a >= lo && a <= hi) || err.push(`작은 사건 나이 ${a}세에 맞는 시기가 없음`));
  MILESTONES.forEach(([, , k]) => ["city", "sea", "mountain"].forEach((b) => scene(k.replace("{born}", b), `이정표 ${k}`)));
  ["edu", "job", "marry", "kids", "career", "move", "crisis", "retire"].forEach((id) => TURNS.some((t) => t.id === id) || err.push(`터닝포인트 ${id} 없음`));
  TURNS.forEach((t) => { if (t.art) scene(t.art, `터닝포인트 ${t.id}`); if (t.opts.length < 2) err.push(`터닝포인트 ${t.id}: 선택지 2개 미만`); t.opts.forEach((o) => scene(o.art, `터닝포인트 ${t.id} 「${o.label}」`)); });
  CRISES.forEach((c) => { scene(c.art, `위기 ${c.id}`); ["endure", "help", "new"].forEach((w) => c.text[w] || err.push(`위기 ${c.id}: ${w} 결과 문장 없음`)); });
  if (ENDINGS.length < 10) err.push(`엔딩이 ${ENDINGS.length}종 (10종 이상 필요)`);
  ENDINGS.forEach((e) => scene(e.art, `엔딩 ${e.key}`));
  if (!ENDINGS[ENDINGS.length - 1].if({})) err.push("마지막 엔딩은 어떤 경우에도 맞아야 함(빈 인생 대비)");
  scene("ending", "엔딩");
  const used = new Set(Object.values(SCENES).map((s) => s.bg));
  BG_KEYS.forEach((b) => used.has(b) || err.push(`배경 ${b}가 어느 장면에도 안 쓰임`));
  if (BG_KEYS.length !== 12) err.push(`배경이 ${BG_KEYS.length}종 (12종이어야 함)`);
  if (err.length) throw new Error("인생 게임 장면 검사 실패:\n  " + [...new Set(err)].join("\n  "));
}

// ⑥ Life Game + 엔딩 5개
{
  const html = `
<div id="life" class="life">
  <div class="life-start">
    <canvas class="life-pix" id="life-intro" width="96" height="60" role="img" aria-label="태어날 사람 미리보기"></canvas>
    <p class="hint center">그림을 누르면 머리 모양과 옷이 바뀌어요.</p>
    <p>한 사람이 태어나요. 이제부터 그 사람으로 일생을 살게 돼요. <strong>시간 제한은 없어요.</strong> 장면은 「다음」을 눌러야 넘어가요.</p>
    <p>진학이나 결혼 같은 <strong>인생의 터닝포인트를 직접 고르면</strong> 그 뒤에 일어나는 일과 곁에 있는 사람, 엔딩이 고른 대로 달라져요. 한 판은 5~10분쯤 걸려요.</p>
    <form class="life-setup" id="life-setup" autocomplete="off">
      <fieldset class="seg"><legend>성별</legend>
        <label><input type="radio" name="look" value="m"><span>남</span></label><label><input type="radio" name="look" value="f"><span>여</span></label><label><input type="radio" name="look" value="n" checked><span>선택 안 함</span></label>
      </fieldset>
      <fieldset class="seg"><legend>태어난 곳</legend>
        <label><input type="radio" name="born" value="city" checked><span>도시</span></label><label><input type="radio" name="born" value="sea"><span>바닷가</span></label><label><input type="radio" name="born" value="mountain"><span>산골</span></label>
      </fieldset>
      <div class="life-row">
        <label>띠<select name="tti">${TTI_KEYS.map((k, i) => `<option value="${i}">${esc(tti[k].name)}</option>`).join("")}</select></label>
        <label>이름 (선택)<input name="name" maxlength="8" placeholder="비워 둬도 돼요"></label>
      </div>
      <p class="hint">성별은 그림 속 옷차림에만 써요. 이름은 결과 화면에만 나오고, 결과 이미지나 공유 문구에는 들어가지 않아요. 이름도 고른 길도 저장하거나 보내지 않아요.</p>
      <div class="life-start-btns tk-acts"><button type="button" class="btn ghost" data-act="random">랜덤 탄생</button><button class="btn big" type="submit">태어나기</button></div>
      <p class="hint life-done" id="life-done" hidden></p>
    </form>
  </div>
</div>`;
  const types = Object.fromEntries(LIFE_KEYS.map((k) => [k, { name: fill(guides.lifeTypes[k].name), epitaph: fill(guides.lifeTypes[k].epitaph) }]));
  checkLife(); // 페이지를 쓰기 전에 검사
  toolPage(toolById.life, html, { scripts: ["pixel.js", "life-data.js", "life.js"], dataJson: { types, slugs: LIFE_SLUG, tti: TTI_KEYS.map((k) => ({ key: k, name: tti[k].name })) } });

  LIFE_KEYS.forEach((k) => {
    const d = guides.lifeTypes[k];
    const p = `/story/life/${LIFE_SLUG[k]}/`;
    const items = [["홈", "/"], ["이야기 게임", "/story/"], ["Life Game", "/story/life/"], [d.name, p]];
    const len = fill(d.text).trim().length;
    if (len < 300) warnings.push(`${p} 본문 ${len}자 (<300, noindex)`);
    const body = `${crumbHtml(items)}
<article class="result-page">
  <header class="page-head"><h1>${t(d.name)}</h1><p class="lead">${t(d.summary)}</p></header>
  <div class="result-card life-card" data-card-title="Life Game" data-card-main="${t(d.name)}" data-card-sub="${t(d.epitaph)}">
    <div class="rc-emoji">${ART.life}</div><div class="rc-main">${t(d.name)}</div><p>“${t(d.epitaph)}”</p>
  </div>
  ${shareBar({ title: `Life Game: ${fill(d.name)}`, text: fill(d.epitaph), path: p })}
  <p class="center"><a class="btn ghost" href="${u("/story/life/")}">나도 한 번 살아 보기</a></p>
  ${MORE}
  <section class="prose">${fill(d.text).split(/\n+/).map((x) => `<p>${esc(x)}</p>`).join("")}
  <h2>Life Game의 다섯 가지 인생 성향</h2><ul>${LIFE_KEYS.map((x) => `<li><a href="${u(`/story/life/${LIFE_SLUG[x]}/`)}">${t(guides.lifeTypes[x].name)}</a> — ${t(guides.lifeTypes[x].summary)}</li>`).join("")}</ul></section>
  ${recoHtml(["today", "reaction", "personality"])}
</article>`;
    write(p, layout({ title: `Life Game 엔딩: ${fill(d.name)}`, desc: `Life Game 결과 ${fill(d.name)}: ${fill(d.summary)}. “${fill(d.epitaph)}”`, path: p, body, ogType: "article", noindex: true /* P2-75 Life Game 엔딩 5쪽 색인 제외 */, jsonld: [crumbs(items)] }));
  });
}

// 옛 주소(/brain/…, 폐지된 반응 스타일 결과 페이지) → 새 주소로 이동 (색인 제외)
const MOVED_ALL = [];
{
  const moved = [["/brain/", "/arcade/"], ["/brain/reaction/", "/arcade/reaction/"], ...REACTION_KEYS.flatMap((k) => [[`/brain/reaction/${REACTION_SLUG[k]}/`, "/arcade/reaction/"], [`/arcade/reaction/${REACTION_SLUG[k]}/`, "/arcade/reaction/"]])];
  moved.push(...FUN_MOVED); // P2-49 운세·재미 이동
  moved.push(["/pdf/word-to-pdf/", "/docx-to-pdf/"]); // P2-65 옛 워드 PDF 변환(간단) → 워드 PDF 변환(DOCX)
  moved.push(["/hwp-to-pdf/", "/hwp-viewer/"]); // P2-64d 한글 PDF 변환 → 한글 파일 뷰어·PDF 변환(통합)
  if (moved.some(([f]) => pageHtml.has(f))) throw new Error("P2-49 리디렉트가 실제 페이지를 덮어씀");
  MOVED_ALL.push(...moved); // P2-77 분리할 때 본 사이트 이동 쪽이 최종 주소로 바로 가게
  for (const [from, to] of moved) {
    const file = path.join(DIST, from, "index.html");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // P2-49 쿼리·# 뒤(사주·사다리 공유 링크, 16유형 #r= 점수, 띠 앵커)를 그대로 붙여 이동. 스크립트가 꺼져 있으면 meta refresh로 주소만 이동
    fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><link rel="canonical" href="${abs(to)}"><script>location.replace(${JSON.stringify(u(to))}+location.search+location.hash)</script><meta http-equiv="refresh" content="0;url=${u(to)}"><a href="${u(to)}">이동했어요</a>`);
  }
}

// P2-50 투자 툴 안내 문구(시작·결과 화면·카테고리 페이지 공통)
const STOCK_WARN = "교육·재미용이에요. 투자 권유가 아니에요. SOXL·TQQQ·KORU는 하루 수익률의 3배를 따라가는 레버리지 ETF라 위험이 매우 크고, 오래 들고 있으면 기초 지수보다 손실이 커질 수 있어요.";
// ---------- 펭귄 툴즈 실용 툴 ----------
// P2-75 분류 허브 고유 안내(content/hubs.mjs): 하는 일 → 상황별 고르기 → 자주 겪는 문제. 목록(서랍) 앞에 둠. 800자 미만이면 경고
const HUB_LEN = {};
function hubGuideHtml(k) {
  const h = HUBS[k];
  if (!h) { if (k !== "fun") warnings.push(`/${k}/ 허브 안내 원고 없음 (content/hubs.mjs)`); return { pick: "", prose: "" }; }
  for (const [, id] of h.pick || []) if (!anyById[id]) throw new Error(`hubs.${k}: 없는 툴 id ${id}`);
  const len = [h.lead, ...(h.pick || []).flatMap(([a, , c]) => [a, c]), ...(h.sections || []).flatMap((x) => [x.h, x.p || "", ...(x.list || [])])].reduce((n, x) => n + fill(x).trim().length, 0);
  HUB_LEN[k] = len;
  const hubMin = MAIN_CATS.includes(k) ? 1000 : 800; // P2-78 상황별 묶음 허브는 1,000자 이상(분량 유지)
  if (len < hubMin) warnings.push(`/${k}/ 허브 안내 ${len}자 (<${hubMin})`);
  // P2-77b 대표님 지시 「홈 디자인 그대로」: 상황별 고르기는 홈 분류 카드와 같은 줄(그림 + 굵은 상황 + 툴 이름·설명) 카드로, 안내 글(lead·근거·자주 겪는 문제)은 카드 아래 prose로
  return {
    pick: (h.pick || []).length ? `<section class="tcat tcat-pick t-${k}" aria-labelledby="hp-${k}"><header class="tcat-h"><h2 id="hp-${k}">상황별로 이렇게 골라 보세요</h2></header><ul class="tlist tlist-pick">${h.pick.map(([sit, id, note]) => `<li><a href="${u(anyById[id].path)}"><span class="ti">${ART[id]}</span><span class="tn"><b>${t(sit)}</b><small><span class="pk-t">${esc(anyById[id].title)} ›</span> ${t(note)}</small></span></a></li>`).join("")}</ul></section>` : "",
    prose: `<section class="prose hub-guide" aria-label="${esc(UCATS[k].name)} 툴 고르는 법">
<p class="hub-lead">${t(h.lead)}</p>
${(h.sections || []).map((x) => `<h2>${t(x.h)}</h2>${x.p ? `<p>${t(x.p)}</p>` : ""}${x.list ? `<ul>${x.list.map((y) => `<li>${t(y)}</li>`).join("")}</ul>` : ""}`).join("\n")}
</section>`,
  };
}
// P2-86 meta description을 150자 안쪽으로: 앞부분(head) 뒤에 rest의 문장을 들어가는 만큼만 붙임(문장 중간에서 자르지 않음)
function fitDesc(head, rest, max = 150) {
  let out = head;
  for (const sen of fill(rest).split(/(?<=\.)\s+/)) { if ([...`${out} ${sen}`].length > max) break; out = `${out} ${sen}`; }
  return out;
}
// 실용 툴 카테고리 페이지 (/pdf/ /image/ /text/ /calc/)
for (const [k, c] of Object.entries(UCATS)) {
  const list = c.ids ? c.ids.map((id) => utilById[id]) : utilsIn(k); // P2-49 운세·재미 포함 // P2-78 주제 쪽(house)은 정해 둔 툴만
  const items = c.sub ? [["홈", "/"], [UCATS[c.sub].name, `/${c.sub}/`], [c.name, `/${k}/`]] : [["홈", "/"], [c.name, `/${k}/`]]; // P2-78 sub(묶음 안 주제 쪽)이 있으면 3단 — 추가 G 뒤로는 쓰는 곳 없음
  const hubH1 = c.h1 || `${c.name} 툴`;
  const inv = k === "invest"; // P2-50 투자: 파일 안내 대신 교육·재미용·투자 권유 아님 안내
  const house = k === "house"; // P2-63b 내 집 마련: 파일 안내 대신 필터·내 위치 안내
  const fun = k === "fun"; // P2-49 운세·재미: 파일 안내 대신 입력값 안내 + 띠·별자리·16유형·띠별 운세 바로가기
  const body = `${crumbHtml(items)}
<header class="page-head"><h1>${esc(hubH1)}</h1></header>
${(() => { const g = hubGuideHtml(k); const others = [...Object.entries(UCATS).filter(([kk, cc]) => kk !== k && !cc.sub && isPlayPath(`/${kk}/`) === isPlayPath(`/${k}/`)).map(([kk, cc]) => [cc.name, `/${kk}/`]), ...(isPlayPath(`/${k}/`) ? [["게임", PLAY.path]] : [])]; return `<div class="hub-cards">${tcatHtml(k, list, { tag: "h2", id: "hub-list", cls: "tcat-wide", more: false, name: hubH1, head: false /* P2-83 h1과 같은 이름 줄 삭제 */ }).replace(/<header hidden>[\s\S]*?<\/header>/, "")}</div>
<nav class="hub-others" aria-label="${isPlayPath(`/${k}/`) ? "다른 분류" : "다른 상황"}">${others.map(([n, h]) => `<a href="${u(h)}">${esc(n)}</a>`).join("")}</nav>
${MORE}<section class="prose"><p>${esc(c.desc)}</p>${inv ? `<p>${esc(STOCK_WARN)}</p>` : ""}</section>${g.pick}
${fun ? FUN_EXTRA() : ""}
${g.prose}`; })() /* P2-83 허브: 제목·첫 문장 → 툴 목록(그림+이름) → 다른 묶음 한 줄 → 「자세히 보기」(상황별 고르기·바로가기 칩·안내 글). 다른 묶음 카드 격자는 한 줄 링크로 */}`;
  write(`/${k}/`, layout({ title: c.seo || `${c.name} 툴 — 무료` /* P2-49 seo */, desc: fitDesc(`${hubH1} 모음: ${list.map((x) => x.title).join(", ")}.`, c.desc) /* P2-86 150자 안쪽: 뒤 문장부터 뺌 */, path: `/${k}/`, body, wide: true /* P2-77b 홈과 같은 넓이 */, jsonld: [crumbs(items)] }));
}

// 파일 넣는 칸(공통). input이 칸 전체를 덮어서 누르거나 끌어다 놓으면 파일이 들어감
const dropHtml = ({ accept, multiple = false, label, limit, safe = true }) => `
<div class="drop">
  <input type="file" accept="${accept}"${multiple ? " multiple" : ""} aria-label="${esc(label)} — 파일 선택" aria-describedby="drop-limit">
  <span class="drop-art" aria-hidden="true">${sv(`<path d="M60 84V34M40 52l20-20 20 20" fill="none" stroke="${K}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 80v16a6 6 0 0 0 6 6h64a6 6 0 0 0 6-6V80" fill="none" stroke="${K}" stroke-width="8" stroke-linecap="round"/>`)}</span>
  <strong>${esc(label)}</strong>
  <span class="drop-or">여기로 끌어다 놓거나 <span class="btn ghost drop-btn">파일 선택</span></span>
  <small id="drop-limit">${esc(limit)}</small>
</div>
${safe ? `<p class="safe">${esc(SAFE)}</p>` : ""}`; // P2-82 미리보기 띠가 있는 툴은 서버 문구를 미리보기 옆 한 곳(pvSafe)에만 둠(safe: false)
const tkTail = (runLabel, { disabled = true } = {}) => `
<div class="tk-msg" role="alert" hidden></div>
${runLabel ? `<button class="btn big tk-run" type="button" data-run${disabled ? " disabled" : ""}>${esc(runLabel)}</button>` : ""}
<div class="tk-progress" role="status" hidden><span class="spin" aria-hidden="true"></span><span class="tk-progress-text">처리 중…</span><span class="tk-bar" aria-hidden="true"><i></i></span></div>
<div class="tk-result" hidden><div class="tk-result-body" aria-live="polite"></div></div>`;
// P2-82 결과 미리보기 공통 틀: 단계 표시(올리기 → 미리보기 → 받기) + 미리보기 상자. 화면 코드는 tool-kit.js PT.preview·PT.flow
// limit: 툴 원고(tools.mjs limits)에 있는 한도 숫자만 씀(빌드 때 대조). lost: 결과에서 빠질 수 있는 것(limits와 같은 내용, 짧게)
const PV = {}; // 툴 id → { limit, lost } (빌드 점검용)
const PV_SAFE = "파일은 서버로 올라가지 않습니다 · 횟수 제한 없음";
const pvSafe = (limit) => `<p class="pv-safe">${esc(PV_SAFE)} · ${esc(limit)}</p>`;
const pvLost = (lost) => `<p class="pv-lost">${esc(lost)}</p>`;
const stepsHtml = () => `<ol class="tk-steps" aria-label="진행 단계"><li aria-current="step"><span>올리기</span></li><li><span>미리보기</span></li><li><span>받기</span></li></ol>`;
const pvHtml = (id, { limit, lost }) => {
  PV[id] = { limit, lost, strip: true };
  return `<section class="pv" hidden aria-labelledby="pv-h">
  <div class="pv-top"><h2 class="pv-h" id="pv-h">저장될 모양 미리보기</h2><p class="pv-sum" aria-live="polite"></p></div>
  ${pvSafe(limit)}
  <ol class="pv-strip" aria-label="결과 쪽 순서"></ol>
  <button type="button" class="btn ghost pv-all" hidden>쪽 그림 모두 보기</button>
  ${pvLost(lost)}
</section>`;
};
// 툴 페이지에 항상 보이는 「잠깐 쉬어 가기」 게임 카드: 체류시간 긴 게임으로 안내(대표님 지시)
const REST_GAMES = ["rpg", "hellchosun", "hell", "life", "mines"]; // P2-60 지뢰찾기 후보 추가
const restCard = (id) => {
  const g = toolById[REST_GAMES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % REST_GAMES.length]];
  const lt = PLAY_TIME[g.id]; // P2-61
  return `<a class="rest-card t-${g.cat}" href="${u(g.path)}"><span class="fun-art">${ART[g.id]}</span><span class="ff-body"><em>잠깐 쉬어 가기${lt ? ` · ${esc(lt)}` : ""}</em><b>${esc(g.title)}</b><span>${esc(g.hook)}</span></span><span class="ff-go">한 판 ›</span></a>`;
};
// P2-77 「잠깐 쉬어 가기」 게임 카드는 오락실 쪽(투자 툴)에만. 본 사이트 툴 페이지에는 오락 링크를 두지 않음
const sameSide = (a, b) => isPlayPath(a) === isPlayPath(b);
const nextHtml = () => `<div class="tk-next" hidden></div>`; // P2-83 툴 상자 안 「다음 툴」 칩 줄·「잠깐 쉬어 가기」 카드 삭제(툴 바로 아래 「이어서 쓰기 좋은 툴」 한 줄과 겹침). 화면 코드가 .tk-next를 찾으므로 빈 자리만 남김
// P2-77 툴 하단 추천: 같은 분류 툴 먼저 → 다음 툴 → 나머지(같은 사이트 툴만) 4개 + 이 툴을 쓴 가이드
const recoIds = (tool) => [...new Set([...utilsIn(tool.cat).map((x) => x.id), ...NEXT[tool.id], ...UTIL_RANK])].filter((x) => x !== tool.id && utilById[x] && sameSide(utilById[x].path, tool.path)).slice(0, 4);
const relGuides = (id) => GUIDES.filter((g) => (g.tools || []).includes(id));
const relGuideHtml = (id) => { const gs = relGuides(id); return gs.length ? `<section class="reco rel-guides"><h2>이 툴을 쓴 가이드</h2><ul class="gb-list">${gs.map((g) => `<li><a href="${u(g.path)}"><b>${esc(fill(g.title).split(" — ")[0])}</b></a></li>`).join("")}</ul></section>` : ""; };

// ---------- P2-78 C절 툴 공통 틀: 사용 예시 표(화면 실측 3줄) → 공식 출처 → 관련 가이드(없으면 같은 묶음 가이드) · 머리에 최종 검토일 ----------
let _PAYC = null;
const payCalc = () => { if (!_PAYC) { const c = {}; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "pay-calc.js"), "utf8"), c); _PAYC = c.PAYCALC; } return _PAYC; };
const COMMON = { ex: [], src: [], guide: [], missing: [], payMismatch: [] };
function payExRows(e, R) {
  const P = payCalc(), won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
  return e.rows.map(([o, label]) => {
    if (e.pay === "salary") { const r = P.salary(R, { nontax: 200000, family: 1, kids: 0, ratio: 1, date: R.basis, ...o }); return [r.net, label, `월 실수령액 ${won(r.net)} (공제 ${won(r.ded)})`]; }
    if (e.pay === "weekly") { const wage = o.wage === "min" ? R.minWage[R.year] : o.wage; const r = P.weekly(R, { wage, hours: o.hours }); return [r.month, o.wage === "min" ? label.replace("최저시급", `${R.year}년 최저시급 ${won(wage)}`) : label, `예상 월급(세전) ${won(r.month)} · 주휴수당 주 ${won(r.holiday)}`]; }
    if (e.pay === "severance") { const r = P.severance(R, o); return [r.pay, label, `예상 퇴직금(세전) ${won(r.pay)} · 재직 ${r.days}일${r.eligible ? "" : " · 1년 미만이라 법정 대상 아님 안내"}`]; }
    const r = P.unemp(R, { daily: (o.monthly * 3) / 91, age: o.age, period: o.period, hours: o.hours, year: UNEMP_Y });
    return [r.total, label, `총 ${won(r.total)} · 하루 ${won(r.day)} × ${r.days}일${r.capped ? "(상한)" : r.floored ? "(하한)" : ""}`];
  });
}
function toolCommonHtml(tool) {
  const e = TOOL_EX.tools[tool.id];
  if (!e) { COMMON.missing.push(tool.id); return ""; }
  let rows = e.rows, note = "";
  if (e.pay) {
    const cur = payExRows(e, PAY), base = payExRows(e, PAY_2026), meas = e.measured2026 || [];
    e.rows.forEach(([, , m], i) => { const want = m || meas[i]; if (want && Number(want.replace(/,/g, "")) !== base[i][0]) COMMON.payMismatch.push(`${tool.id} ${i + 1}행: 화면 ${want} ≠ 계산 ${base[i][0]}`); });
    rows = cur.map(([, a, b]) => [a, b]);
    note = `2026년 요율로는 03팀이 화면에서 잰 값과 같은 것을 빌드할 때마다 확인하고, 표의 숫자는 화면과 같은 계산식으로 ${PAY.year}년 요율(기준일 ${TODAY_PH})에 맞춰 다시 계산해 넣어요. 참고용 추정치예요.`;
  }
  if (rows.length >= 3) COMMON.ex.push(tool.id);
  const ex = `<section class="tool-ex" aria-labelledby="ex-h"><h2 id="ex-h">사용 예시</h2><div class="table-wrap"><table class="dd-table ex-table"><thead><tr><th scope="col">넣은 값</th><th scope="col">화면에 나온 결과</th></tr></thead><tbody>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join("")}</tbody></table></div>${note ? `<p class="hint">${esc(note)}</p>` : ""}</section>`; // P2-83 「확인한 날」 줄 삭제(검토일은 접힌 상자 끝 tool-meta에 남음)
  let src = "";
  if (Array.isArray(e.sources) && e.sources.length) { COMMON.src.push(tool.id); src = `<section class="prose tool-src" aria-labelledby="src-h"><h2 id="src-h">공식 출처</h2><ul>${e.sources.map(([n, url]) => `<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(n)}<span class="sr"> (새 창, 외부 사이트)</span></a></li>`).join("")}</ul></section>`; }
  else if (e.sources === "pay") COMMON.src.push(tool.id); // 페이지의 「기준·출처」 절
  return ex + src;
}
// 관련 가이드: 이 툴을 쓴 가이드 → 없으면 같은 묶음 툴의 가이드(최대 3편) → 그것도 없으면 가이드 모음 링크
function toolGuideHtml(tool) {
  const own = relGuides(tool.id);
  if (own.length) { COMMON.guide.push(tool.id); return relGuideHtml(tool.id); }
  const same = GUIDES.filter((g) => (g.tools || []).some((id) => utilById[id] && utilById[id].cat === tool.cat)).slice(0, 3);
  COMMON.guide.push(tool.id);
  return `<section class="reco rel-guides"><h2>${same.length ? `「${esc(UCATS[tool.cat].name)}」 가이드` : "툴 사용 가이드"}</h2>${same.length ? `<ul class="gb-list">${same.map((g) => `<li><a href="${u(g.path)}"><b>${esc(fill(g.title).split(" — ")[0])}</b></a></li>`).join("")}</ul>` : ""}<p class="gb-more"><a href="${u("/guide/")}">가이드 전체 보기 ›</a></p></section>`;
}

// ---------- P2-86 접기 글 속 툴 이름 → 내부 링크 ----------
// 원고에 「이미지 용량 줄이기」처럼 툴 이름을 낫표로 적은 곳의 첫 번째만 그 툴로 잇는다(같은 사이트 툴만, 자기 자신·제목·이미 링크 안은 건너뜀, 쪽마다 최대 max개).
// 글은 그대로 두고 <a>만 씌움 → 글자 수·문장 변화 없음
const LINK_NAME = (() => { const m = new Map(); for (const x of UTILS) for (const n of [x.title, x.oldTitle, x.longH1 && x.longH1.split(" — ")[0]]) if (n && !m.has(n)) m.set(n, x); return m; })();
function linkTools(html, self, max = 3) {
  const used = new Set([self.id]); let n = 0;
  const pass = (src, re, pick) => { let inA = 0, inH = 0; return src.split(/(<[^>]+>)/).map((seg) => {
    if (seg.startsWith("<")) { if (/^<a[\s>]/.test(seg)) inA++; else if (seg === "</a>") inA--; else if (/^<(h[1-6]|figure|figcaption|script|style|textarea|button|summary|label|select|option|th|code)[\s>]/.test(seg)) inH++; else if (/^<\/(h[1-6]|figure|figcaption|script|style|textarea|button|summary|label|select|option|th|code)>/.test(seg)) inH--; return seg; }
    if (inA || inH || n >= max) return seg;
    return seg.replace(re, (all, name) => { const x = pick(name); if (!x || used.has(x.id) || n >= max || !sameSide(x.path, self.path)) return all; used.add(x.id); n++; LINKED[self.id] = (LINKED[self.id] || 0) + 1; return all.replace(name, `<a href="${u(x.path)}">${name}</a>`); });
  }).join(""); };
  // ① 「툴 이름」 ② 링크가 2개 미만이면 낫표 없이 적힌 긴 이름(4자 이상, 예: 이미지 용량 줄이기)도 첫 번째만
  let out = pass(html, /「([^」<]{2,30})」/g, (name) => LINK_NAME.get(name.replace(/&#39;/g, "'")));
  if (n < 2) out = pass(out, plainRe(), (name) => LINK_NAME.get(name));
  return out;
}
let _plainRe = null; // 툴 이름에는 정규식 특수문자가 없지만(·, 공백, 괄호 없음) 혹시 몰라 이스케이프
const plainRe = () => _plainRe || (_plainRe = new RegExp("(" + [...LINK_NAME.keys()].filter((k) => k.length >= 4).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&")).join("|") + ")", "g"));
const LINKED = {}; // 툴 id → 접기 글에 넣은 툴 링크 수(빌드 보고용)

// 실용 툴 페이지 공통 본문: 제목 → [툴 상자: 넣기 → 처리 → 내려받기 → 다음 툴] → 광고(높이 확보) → 사용법·예시·한계 → FAQ → 추천
// fileTool: 파일 툴이면 결과가 나온 뒤에 「다음 툴」을 보이고, 입력형 툴(글자수·D-day)은 처음부터 보임
function utilPage(tool, toolHtml, { scripts = [], vendor = [], after = "", fileTool = true, csp = true } = {}) { // P2-73 csp: 툴별 CSP 문자열(기본은 공통 CSP)
  const g = toolText[tool.id];
  if (!g) throw new Error(`tools.${tool.id} 원고 없음`);
  const len = [...g.howto, g.example, g.limits, ...g.faq.map((f) => f.a)].reduce((n, x) => n + fill(x).trim().length, 0);
  if (len < 300) warnings.push(`${tool.path} 툴 원고 ${len}자 (<300, noindex)`);
  const items = [["홈", "/"], [UCATS[tool.cat].name, `/${tool.cat}/`], [tool.title, tool.path]];
  const body = `
${crumbHtml(items)}
<article class="tool util">
  <header class="page-head">
    ${tool.beta ? '<span class="eyebrow beta-tag">베타</span>' : ""}
    <h1>${esc(tool.h1)} ${favBtn(tool, "fav-title")}</h1>
  </header>
  <section class="tool-box tk" id="tool" data-tool="${tool.id}">
    ${toolHtml}
    ${nextHtml(tool.id, fileTool)}
  </section>
  ${recoRows(recoIds(tool), "이어서 쓰기 좋은 툴", "reco-short")}
  ${adSlotFixed("below-tool")}
  ${MORE}
  ${linkTools(`<section class="prose">
    <h2>${esc(tool.longH1)}</h2>
    <p>${t(g.intro)}</p>
    <h2>${esc(tool.title)} 사용법</h2>
    <ol>${g.howto.map((x) => `<li>${t(x)}</li>`).join("")}</ol>
    <h2>예시</h2>
    <p>${t(g.example)}</p>
    <h2>주의사항과 한계</h2>
    <p>${t(g.limits)}</p>${(g.sections || []).map((x) => `
    <h2>${t(x.h)}</h2>${x.p ? `<p>${t(x.p)}</p>` : ""}${x.img ? `<figure class="g-fig"><img src="${u(x.img.src)}" alt="${t(x.img.alt)}" width="${x.img.w}" height="${x.img.h}" loading="lazy" decoding="async">${x.img.cap ? `<figcaption>${t(x.img.cap)}</figcaption>` : ""}</figure>` : ""}${x.list ? `<ul>${x.list.map((y) => `<li>${t(y)}</li>`).join("")}</ul>` : ""}${x.steps ? `<ol>${x.steps.map((y) => `<li>${t(y)}</li>`).join("")}</ol>` : ""}`).join("")}
  </section>
  ${after}
  ${toolCommonHtml(tool)}
  ${faqHtml(g.faq)}`, tool) /* P2-86 접기 글·기준표·FAQ 답 속 툴 이름 → 내부 링크 */}
  ${toolGuideHtml(tool)}
</article>`;
  write(tool.path, layout({ title: tool.seo, desc: tool.desc, path: tool.path, body, csp, vendor, scripts: ["tool-kit.js", ...scripts], noindex: len < 300 || g.noindex === true, jsonld: [faqLd(g.faq), crumbs(items), { "@context": "https://schema.org", "@type": "WebApplication", name: tool.title, url: abs(tool.path), applicationCategory: "UtilitiesApplication", operatingSystem: "Any", offers: { "@type": "Offer", price: "0", priceCurrency: "KRW" } }] }));
}

// PDF 합치기
utilPage(utilById.pdfmerge, `${stepsHtml()}${dropHtml({ accept: ".pdf,application/pdf", multiple: true, label: "합칠 PDF 파일을 넣어 주세요", limit: "PDF · 파일당 50MB · 30개 · 합계 200MB까지", safe: false })}
<ul class="flist" hidden></ul>
<p class="hint tk-hint-two" hidden>PDF를 하나 더 넣어 주세요. 두 개 이상이어야 합칠 수 있어요.</p>
${pvHtml("pdfmerge", { limit: "파일 하나 50MB, 한 번에 30개·합계 200MB까지", lost: "책갈피(목차), 양식 입력 칸, 일부 링크는 합친 파일에서 빠질 수 있어요." })}
${tkTail("PDF 합치기")}`, { scripts: ["t-pdfmerge.js"] }); // P2-69 pdf-lib는 페이지를 열 때 받지 않음(tool-kit.js PT.needPdf: 파일을 넣거나 처리할 때)

// PDF 나누기
utilPage(utilById.pdfsplit, `${stepsHtml()}${dropHtml({ accept: ".pdf,application/pdf", label: "나눌 PDF 파일을 넣어 주세요", limit: "PDF 1개 · 100MB까지 · 한 쪽씩 나누기는 500쪽까지", safe: false })}
<div class="tk-opts" hidden>
  <p class="tk-info"></p>
  <fieldset class="seg"><legend>나누는 방식</legend>
    <label><input type="radio" name="mode" value="range" checked><span>페이지 범위 추출</span></label><label><input type="radio" name="mode" value="each"><span>한 쪽씩 나누기</span></label>
  </fieldset>
  <div class="range-row"><label>뽑을 페이지<input name="range" inputmode="text" autocomplete="off" placeholder="예: 1-3, 5" aria-describedby="range-err"></label><p class="field-err range-err" id="range-err" role="alert" hidden></p></div>
</div>
${pvHtml("pdfsplit", { limit: "파일 하나 100MB, 한 쪽씩 나누기는 500쪽까지", lost: "책갈피와 양식 입력 칸은 나눈 파일에 남지 않을 수 있어요." })}
${tkTail("범위 추출하기")}`, { vendor: ["fflate.min.js"], scripts: ["t-pdfsplit.js"] }); // P2-69 pdf-lib 늦게 받기

// JPG PDF 변환
utilPage(utilById.img2pdf, `${stepsHtml()}${dropHtml({ accept: ".jpg,.jpeg,.png,image/jpeg,image/png", multiple: true, label: "PDF로 만들 이미지를 넣어 주세요", limit: "JPG·PNG · 장당 20MB · 50장 · 합계 200MB까지 · Ctrl+V로 붙여 넣기", safe: false })}
<ul class="flist thumbs" hidden></ul>
<div class="tk-opts" hidden>
  <fieldset class="seg"><legend>용지</legend>
    <label><input type="radio" name="paper" value="a4" checked><span>A4 (자동 방향)</span></label><label><input type="radio" name="paper" value="fit"><span>원본 크기</span></label>
  </fieldset>
  <label>A4 여백<select name="margin"><option value="0">없음</option><option value="24" selected>좁게</option><option value="48">보통</option></select></label>
</div>
${pvHtml("img2pdf", { limit: "한 장 20MB, 한 번에 50장·합계 200MB까지", lost: "사진은 원본 화질 그대로 들어가요. 그래서 사진이 많으면 PDF 용량도 커져요." })}
${tkTail("PDF 만들기")}`, { scripts: ["t-img2pdf.js"] }); // P2-69 pdf-lib 늦게 받기

// P2-65 옛 「워드 PDF 변환(간단)」(mammoth)은 폐지 → /pdf/word-to-pdf/는 /docx-to-pdf/로 이동(아래 moved)

// P2-64 한글 파일 뷰어·PDF 변환(HWP·HWPX, 베타): hwp-doc.js(HWPX)·hwp5-doc.js(HWP 5.0, P2-64d 자체 해석기) → 공통 문서 모델 → hwp-render.js 그리기, t-hwp.js 화면
// P2-64d 옛 「한글 PDF 변환」(/hwp-to-pdf/)은 이 페이지로 통합 → moved로 이동. 한컴 공개 문서 이용 조건에 따라 툴 페이지 하단과 /licenses/에 고지 문구
const HWP_OFFICIAL = "https://www.hancom.com/support/downloadCenter/download"; // 한컴 다운로드 센터(공식 뷰어)
// P2-64c 문서 뷰어(세 페이지 공통): 제목 바로 아래 뷰어. 처음엔 큰 「파일 열기」 칸, 열면 도구 막대 + 쪽 미리보기 + 회색 작업 영역에 A4 종이를 쪽마다 쌓음
const HV_I = { // 도구 막대 아이콘(선 그림, 이름은 옆 글자나 화면 읽기용 글자로)
  side: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
  in: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>',
  print: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3"/><rect x="7" y="14" width="10" height="7"/></svg>',
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7v12h18V9h-9l-2-2z"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
};
const HV_ZOOMS = [50, 75, 90, 100, 125, 150, 200];
const hvZoomSel = `<select class="hv-zsel" aria-label="배율"><option value="width">폭 맞춤</option><option value="page">쪽 맞춤</option>${HV_ZOOMS.map((z) => `<option value="${z}">${z}%</option>`).join("")}<option value="custom" hidden>100%</option></select>`;
const docViewerHtml = ({ drop, warn, help, hint, pv }) => `${tkTail("")}
${help}
<div class="pv-cap hv-pvx" hidden><div class="pv-top"><h2 class="pv-h">저장될 모양 미리보기</h2><button type="button" class="btn ghost hv-side-m" aria-pressed="true">쪽 미리보기 접기</button></div><p class="pv-sum">「PDF로 저장」을 누르면 아래 쪽 모양 그대로 저장돼요.</p>${pvSafe(pv.limit)}</div>
<div class="hv" id="hwpv" data-state="empty">
  <div class="hv-empty">${drop}</div>
  <div class="hv-app" hidden>
    <div class="hv-bar" role="toolbar" aria-label="문서 보기 도구">
      <div class="hv-g hv-g-file">
        <button type="button" class="hv-b hv-side-btn hv-only-wide" data-act="side" aria-pressed="true" title="쪽 미리보기 열기·닫기">${HV_I.side}<span class="hv-t">쪽 미리보기</span></button>
        <span class="hv-name"></span>
        <select class="hv-files hv-only-wide" aria-label="연 파일" hidden></select>
      </div>
      <div class="hv-g hv-g-page">
        <button type="button" class="hv-b" data-act="prev" title="이전 쪽 (←, PageUp)">${HV_I.prev}<span class="sr">이전 쪽</span></button>
        <span class="hv-pg"><input class="hv-pn" type="text" inputmode="numeric" autocomplete="off" value="1" aria-label="현재 쪽 (번호를 넣고 Enter)"><span class="hv-pt">/ 1</span></span>
        <button type="button" class="hv-b" data-act="next" title="다음 쪽 (→, PageDown)">${HV_I.next}<span class="sr">다음 쪽</span></button>
      </div>
      <div class="hv-g hv-g-zoom hv-only-wide">
        <button type="button" class="hv-b" data-act="zout" title="축소 (Ctrl -)">${HV_I.out}<span class="sr">축소</span></button>
        ${hvZoomSel}
        <button type="button" class="hv-b" data-act="zin" title="확대 (Ctrl +)">${HV_I.in}<span class="sr">확대</span></button>
      </div>
      <div class="hv-g hv-g-act">
        <button type="button" class="hv-b hv-only-wide" data-act="print" title="인쇄">${HV_I.print}<span class="hv-t">인쇄</span></button>
        <button type="button" class="hv-b hv-only-wide" data-act="open" title="다른 파일 열기">${HV_I.open}<span class="hv-t">열기</span></button>
        <button type="button" class="hv-b hv-only-wide" data-act="full" aria-pressed="false" title="전체 화면">${HV_I.full}<span class="sr">전체 화면</span></button>
        <button type="button" class="hv-b hv-only-wide hv-info-btn" data-act="info" aria-expanded="false" aria-controls="hv-info" title="문서 정보">${HV_I.info}<span class="sr">문서 정보</span></button>
        <button type="button" class="hv-b hv-pdf" data-print title="PDF로 저장 (Ctrl+P)">${HV_I.pdf}<span class="hv-t">PDF로 저장</span></button>
        <button type="button" class="hv-b hv-only-narrow hv-info-btn" data-act="more" aria-expanded="false" aria-controls="hv-menu" title="더보기">${HV_I.more}<span class="sr">더보기</span></button>
      </div>
    </div>
    <div class="hv-menu" id="hv-menu" hidden>
      <select class="hv-files" aria-label="연 파일" hidden></select>
      <div class="hv-mrow"><button type="button" class="hv-b" data-act="zout">${HV_I.out}<span class="sr">축소</span></button><span class="hv-zlabel">100%</span><button type="button" class="hv-b" data-act="zin">${HV_I.in}<span class="sr">확대</span></button><button type="button" class="hv-b" data-act="zwidth"><span class="hv-t">폭 맞춤</span></button><button type="button" class="hv-b" data-act="zpage"><span class="hv-t">쪽 맞춤</span></button></div>
      <div class="hv-mrow"><button type="button" class="hv-b" data-act="print">${HV_I.print}<span class="hv-t">인쇄</span></button><button type="button" class="hv-b" data-act="open">${HV_I.open}<span class="hv-t">다른 파일</span></button><button type="button" class="hv-b" data-act="full" aria-pressed="false">${HV_I.full}<span class="hv-t">전체 화면</span></button><button type="button" class="hv-b hv-info-btn" data-act="info" aria-expanded="false" aria-controls="hv-info">${HV_I.info}<span class="hv-t">문서 정보</span></button></div>
    </div>
    <div class="hv-info" id="hv-info" role="dialog" aria-label="문서 정보" hidden><div class="hv-info-body"></div><button type="button" class="hv-b hv-info-x" data-act="info"><span class="hv-t">닫기</span></button></div>
    <div class="hv-body">
      <nav class="hv-side" aria-label="쪽 미리보기"><p class="hv-side-h">저장될 모양</p><ol class="hv-thumbs"></ol></nav>
      <div class="hv-work" tabindex="0" aria-label="문서 쪽"><div class="hwpv-stage hv-pages"></div></div>
    </div>
    <input class="hv-file2" type="file" accept="${drop.match(/accept="([^"]*)"/)[1]}" multiple tabindex="-1" aria-hidden="true">
  </div>
</div>
<p class="hv-hint" hidden>${esc(hint)}</p>
<div class="hv-pvx" hidden>${pvLost(pv.lost)}</div>
${warn}`;
const HV_HINT = "「PDF로 저장」을 누르면 인쇄 창이 열려요. 대상(프린터)을 「PDF로 저장」 또는 「Microsoft Print to PDF」로 고르면 글자가 선택되는 PDF가 만들어져요. 휴대폰은 「PDF로 저장」을 누르면 문서만 담긴 인쇄용 화면이 열리고, 거기서 「인쇄·PDF 저장」을 누르면 돼요.";
const HWP_SPEC_NOTE = "본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다."; // P2-64d 한컴 공개 문서 이용 조건의 필수 문구(store.hancom.com/etc/hwpDownload.do)
const hwpToolHtml = () => docViewerHtml({
  drop: dropHtml({ accept: ".hwp,.hwpx,application/x-hwp,application/haansofthwp,application/vnd.hancom.hwp,application/hwp+zip,application/vnd.hancom.hwpx", multiple: true, label: "열어 보거나 PDF로 바꿀 한글 파일(HWP·HWPX)을 넣어 주세요", limit: "HWP·HWPX · 파일당 50MB · 10개까지" }),
  help: `<div class="hwpv-help" hidden><p>열지 못한 파일은 <a href="${HWP_OFFICIAL}" target="_blank" rel="noopener">한컴 공식 뷰어(한컴 다운로드 센터) ↗<span class="sr"> (새 창, 외부 사이트)</span></a>를 이용해 주세요. 암호·배포용 문서와 한글 97 이전 형식은 여기서 열 수 없어요.</p></div>`,
  warn: `<p class="tk-warn" role="note"><b>원본과 모양이 다를 수 있어요.</b> 줄 바꿈·쪽 나눔·글꼴은 한글 프로그램과 다를 수 있으니 중요한 문서는 원본과 함께 확인하세요. 암호가 걸린 문서와 배포용 문서는 열 수 없어요.</p>`,
  hint: HV_HINT,
  pv: (PV.hwpview = { limit: "파일 하나 50MB까지", lost: "머리말·꼬리말, 쪽 번호, 도형, 차트는 PDF에 안 들어가거나 글자로만 나와요. 줄 바꿈과 쪽 나눔은 한글 프로그램과 다를 수 있어요." }),
});
utilPage(utilById.hwpview, hwpToolHtml(), { vendor: ["fflate.min.js"], scripts: ["hwp-doc.js", "hwp5-doc.js", "hwp-render.js", "t-hwp.js"], after: `<p class="hint hv-spec">${HWP_SPEC_NOTE} · <a href="${u("/licenses/")}#hwp-spec">고지 보기</a></p>` });
// P2-65 워드 PDF 변환(DOCX): 같은 화면 코드, 해석기만 docx-doc.js
utilPage(utilById.docx2pdf, docViewerHtml({
  drop: dropHtml({ accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.doc", multiple: true, label: "PDF로 바꿀 워드 파일(DOCX)을 넣어 주세요", limit: "DOCX · 파일당 50MB · 10개까지 (.doc 미지원)" }),
  help: `<div class="hwpv-help" hidden><p>열지 못한 파일은 워드 프로그램의 「다른 이름으로 저장 → PDF」를 이용해 주세요. 예전 형식(.doc)은 워드에서 「다른 이름으로 저장 → Word 문서(*.docx)」로 저장하면 여기서 열 수 있어요.</p></div>`,
  warn: `<p class="tk-warn" role="note"><b>원본과 모양이 다를 수 있어요.</b> 줄 바꿈·쪽 나눔·글꼴은 워드와 다를 수 있으니 중요한 문서는 원본과 함께 확인하세요. 예전 형식(.doc)은 열 수 없어요.</p>`,
  hint: HV_HINT,
  pv: (PV.docx2pdf = { limit: "파일 하나 50MB까지", lost: "머리글·바닥글, 쪽 번호, 도형, 차트, 메모는 PDF에 들어가지 않아요. 수식은 글자로만 나와요." }),
}), { vendor: ["fflate.min.js"], scripts: ["hwp-doc.js", "docx-doc.js", "hwp-render.js", "t-hwp.js"] });

// 이미지 용량 줄이기
utilPage(utilById.imgcompress, `${dropHtml({ accept: ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp", multiple: true, label: "용량을 줄일 이미지를 넣어 주세요", limit: "JPG·PNG·WEBP · 장당 30MB · 30장까지 · Ctrl+V로 붙여 넣기" })}
<ul class="flist thumbs" hidden></ul>
<div class="tk-opts" hidden>
  <label>품질 <output class="q-out">75</output><input type="range" name="quality" min="10" max="95" step="5" value="75"></label>
  <div class="row2">
    <label>최대 너비<select name="maxw"><option value="0">원본 그대로</option><option value="3840">3840px</option><option value="2560">2560px</option><option value="1920" selected>1920px</option><option value="1280">1280px</option><option value="1024">1024px</option><option value="800">800px</option></select></label>
    <label>저장 형식<select name="format"><option value="jpg" selected>JPG</option><option value="webp">WEBP</option></select></label>
  </div>
</div>
${tkTail("용량 줄이기")}`, { vendor: ["fflate.min.js"], scripts: ["t-imgcompress.js"] });

// P2-72 「파일 이름」 칸(확장자는 칸 밖에 고정). 화면에서 만드는 칸(app.js NALGI.nameFieldHtml)과 같은 모양
const fnameField = (id, def, exts) => `<div class="fname"><label for="${id}">파일 이름</label><span class="fname-row"><input id="${id}" class="fname-in" type="text" value="${esc(def)}" data-def="${esc(def)}" maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="${id}-x"><span class="fname-ext" id="${id}-x">${[].concat(exts).map((x) => "." + x).join(" / ")}</span></span></div>`;

// 배경 지우기(누끼) — P2-26. 엔진(MediaPipe, Apache-2.0)은 사진을 넣을 때 작업자(t-removebg-worker.js)가 받음
utilPage(utilById.removebg, `${dropHtml({ accept: ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp", label: "배경을 지울 사진을 넣어 주세요", limit: "JPG·PNG·WEBP 1장 · 30MB까지 · 긴 변 2048px에 맞춰 처리" })}
<p class="hint rb-first">처음 한 번은 배경 지우기 엔진(약 17MB)을 받아요. 페이지를 열 때가 아니라 사진을 넣을 때 받고, 다음부터는 브라우저에 저장된 파일을 써요.</p>
${tkTail("")}
<div class="rb" hidden>
  <p class="rb-hint" aria-live="polite"></p>
  <div class="rb-view" data-mode="pick"><canvas class="rb-before" aria-hidden="true"></canvas><canvas class="rb-after" role="img" aria-label="배경을 지운 결과"></canvas><span class="rb-line" aria-hidden="true"></span><span class="rb-tag rb-tag-b" aria-hidden="true">원본</span><span class="rb-tag rb-tag-a" aria-hidden="true">결과</span></div>
  <label class="rb-cmp-row">전후 비교<input type="range" class="rb-cmp" min="0" max="100" value="50" aria-label="전후 비교: 왼쪽은 원본, 오른쪽은 결과"></label>
  <fieldset class="seg rb-modes"><legend>사진을 누르면</legend>
    <label><input type="radio" name="rb-mode" value="pick" checked><span>대상 바꾸기</span></label><label><input type="radio" name="rb-mode" value="add"><span>대상 더하기</span></label><label><input type="radio" name="rb-mode" value="erase"><span>지우기 브러시</span></label><label><input type="radio" name="rb-mode" value="restore"><span>되살리기 브러시</span></label>
  </fieldset>
  <label class="rb-brush-row" hidden>브러시 크기 <output class="rb-brush-out">30</output><input type="range" name="rb-brush" min="6" max="90" step="2" value="30"></label>
  <label>가장자리 부드럽게 <output class="rb-soft-out">1</output><input type="range" name="rb-soft" min="0" max="8" step="1" value="1"></label>
  <fieldset class="seg rb-bgs"><legend>배경</legend>
    <label><input type="radio" name="rb-bg" value="none" checked><span>투명</span></label><label><input type="radio" name="rb-bg" value="#ffffff"><span>흰색</span></label><label><input type="radio" name="rb-bg" value="#000000"><span>검정</span></label><label class="rb-custom"><input type="radio" name="rb-bg" value="custom"><span>직접 고르기</span><input type="color" name="rb-color" value="#ffc21a" aria-label="배경색 고르기"></label>
  </fieldset>
  ${fnameField("rb-fname", "배경지운사진-nobg", "png")}
  <div class="rb-actions tk-acts"><button type="button" class="btn big" data-save data-dl-for="rb-fname">PNG 내려받기</button><button type="button" class="btn ghost" data-undo disabled>되돌리기</button><button type="button" class="btn ghost" data-again>처음 결과로</button><button type="button" class="btn ghost" data-new>다른 사진</button></div>
  <p class="rb-stat hint"></p>
</div>`, { scripts: ["t-removebg.js"] });

// P2-46 사진 이어붙이기(캡처 정리): 넣기(선택·끌어 놓기·붙여 넣기) → 순서(끌기) → 배치·자르기 → 미리보기 → 저장
utilPage(utilById.imgmerge, `${dropHtml({ accept: ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp", multiple: true, label: "이어 붙일 사진을 넣어 주세요", limit: "JPG·PNG·WEBP · 장당 30MB · 30장까지 · Ctrl+V로 붙여 넣기" })}
${tkTail("")}
<div class="im" hidden>
  <ol class="im-thumbs" aria-label="사진 순서"></ol>
  <p class="hint im-drag-hint">사진을 끌어서 순서를 바꿔요. 휴대폰에서는 살짝 길게 누른 뒤 끌어요. ◀ ▶로도 옮길 수 있어요.</p>
  <div class="tk-opts im-opts">
    <fieldset class="seg"><legend>붙이는 방향</legend>
      <label><input type="radio" name="mode" value="v" checked><span>세로</span></label><label><input type="radio" name="mode" value="h"><span>가로</span></label><label><input type="radio" name="mode" value="g"><span>격자</span></label>
    </fieldset>
    <label class="im-cols" hidden>열 수<select name="cols"><option value="2" selected>2열</option><option value="3">3열</option><option value="4">4열</option><option value="5">5열</option></select></label>
    <div class="im-long-row"><label class="check"><input type="checkbox" name="long"> 긴 캡처 만들기 (연속 캡처의 겹치는 부분 빼기)</label><p class="hint im-long-note" aria-live="polite" hidden></p></div>
    <div class="im-trimrow"><label class="check"><input type="checkbox" name="trim"> 툴바 자동 자르기 (상태바·주소창·하단 바)</label>
      <div class="im-trim" hidden>
        <p class="hint im-trim-note" aria-live="polite"></p>
        <label>위에서 자르기 <output class="im-t-out">0px</output><input type="range" name="trimTop" min="0" max="900" step="1" value="0"></label>
        <label>아래에서 자르기 <output class="im-b-out">0px</output><input type="range" name="trimBot" min="0" max="900" step="1" value="0"></label>
        <button type="button" class="btn ghost im-auto" data-auto>자동으로 다시 찾기</button>
      </div>
    </div>
    <div class="im-gaps">
      <label>간격 <output class="im-gap-out">0px</output><input type="range" name="gap" min="0" max="60" step="2" value="0"></label>
      <div class="im-row"><label class="im-color">배경색<input type="color" name="bg" value="#ffffff"></label><label class="check"><input type="checkbox" name="border"> 얇은 검정 테두리</label></div>
    </div>
    <fieldset class="seg"><legend>저장 크기</legend>
      <label><input type="radio" name="size" value="orig" checked><span>원본</span></label><label><input type="radio" name="size" value="mid"><span>보통 (1080px)</span></label><label><input type="radio" name="size" value="small"><span>작게 (720px)</span></label>
    </fieldset>
    <fieldset class="seg"><legend>형식</legend>
      <label><input type="radio" name="fmt" value="jpg" checked><span>JPG</span></label><label><input type="radio" name="fmt" value="png"><span>PNG</span></label>
    </fieldset>
  </div>
  <div class="im-preview"><canvas class="im-canvas" role="img" aria-label="미리보기" width="1" height="1"></canvas></div>
  <p class="im-info hint" aria-live="polite"></p>
  <p class="tk-msg note im-note" hidden></p>
  ${fnameField("im-fname", "사진이어붙이기", "jpg")}
  <div class="im-actions tk-acts"><button type="button" class="btn big" data-save data-dl-for="im-fname">이미지 저장</button><button type="button" class="btn ghost" data-clear>모두 지우기</button></div>
</div>`, { scripts: ["t-imgmerge.js"] });

// P2-73 이미지 분할 인쇄(포스터 분할): 그림 넣기 → 용지·방향·배열(장 수|완성 크기|총 매수)·맞춤/채움·여백·겹침·표시 → 격자 미리보기 → PDF 내려받기·바로 인쇄
// 계산식은 src/assets/split-calc.js 한 벌(화면 t-splitprint.js와 아래 대조가 같은 파일을 vm으로 씀). PDF에는 원본 그림을 한 번만 넣고 쪽마다 잘라 보여 줌(pdf-lib, 늦게 받기)
// 빌드 때 손계산 대조(완성 크기 → 매수, 총 매수 → 배열, 자동 방향, 채움, 빈 장, 겹침 이음매, 쪽 크기 pt, 오류, EXIF 방향)를 돌리고 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "split-calc.js"), "utf8"), ctx);
  const SC = ctx.SPLITCALC;
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  let nChk = 0;
  const chk = (name, got, want) => { nChk++; if (!(got === want || (typeof got === "number" && typeof want === "number" && near(got, want)))) throw new Error(`P2-73 분할 인쇄 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const lay = (o) => { const r = SC.layout(o); if (r.err) throw new Error(`P2-73 계산 실패 ${r.err} ${JSON.stringify(o)}`); return r; };
  // 1 완성 크기 → 매수: A4 자동, 여백 5mm, 겹침 10mm, 4000×3000px를 가로 100cm로 → 세로 75cm
  //   세로 용지 인쇄 칸 200×287 → 가로 ⌈(1000−10)÷190⌉ = 6, 세로 ⌈(750−10)÷277⌉ = 3 → 18장
  //   가로 용지 인쇄 칸 287×200 → 가로 ⌈990÷277⌉ = 4, 세로 ⌈740÷190⌉ = 4 → 16장 → 자동은 가로 용지 16장
  const s1 = lay({ paper: "a4", orient: "auto", margin: 5, overlap: 10, mode: "size", wCm: 100, iw: 4000, ih: 3000 });
  chk("1 방향", s1.orient, "l"); chk("1 가로 장", s1.cols, 4); chk("1 세로 장", s1.rows, 4); chk("1 매수", s1.sheets, 16); chk("1 판 가로", s1.W, 4 * 287 - 3 * 10); chk("1 판 세로", s1.H, 4 * 200 - 3 * 10);
  chk("1 완성 가로", s1.view.w, 1000); chk("1 완성 세로", s1.view.h, 750); chk("1 다른 방향 매수", s1.alt.sheets, 18); chk("1 해상도", s1.dpi, 4000 / (1000 / 25.4));
  // 2 완성 크기(세로 지정): A3 세로 고정, 여백 0, 겹침 0, 1000×2000px 세로 120cm → 가로 60cm. 297×420 → ⌈600÷297⌉ = 3, ⌈1200÷420⌉ = 3 → 9장
  const s2 = lay({ paper: "a3", orient: "p", margin: 0, overlap: 0, mode: "size", hCm: 120, iw: 1000, ih: 2000 });
  chk("2 가로 장", s2.cols, 3); chk("2 세로 장", s2.rows, 3); chk("2 매수", s2.sheets, 9); chk("2 완성 가로", s2.view.w, 600);
  // 3 딱 맞는 길이: 여백 0, 겹침 0, A4 세로 2장 가로 = 420mm → 42cm는 2장, 42.1cm는 3장
  chk("3 경계 42cm", lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "size", wCm: 42, iw: 1000, ih: 100 }).cols, 2);
  chk("3 경계 42.1cm", lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "size", wCm: 42.1, iw: 1000, ih: 100 }).cols, 3);
  // 4 총 매수 → 배열: 3장, A4 자동, 여백·겹침 0, 2000×1000px(2:1)
  //   세로 용지 3×1 = 630×297 → 배율 min(0.315, 0.297) = 0.297 → 594×297mm (가장 큼) / 가로 용지 3×1 = 891×210 → 0.21 → 420×210mm
  const s4 = lay({ paper: "a4", orient: "auto", margin: 0, overlap: 0, mode: "count", count: 3, fit: "fit", iw: 2000, ih: 1000 });
  chk("4 방향", s4.orient, "p"); chk("4 가로 장", s4.cols, 3); chk("4 세로 장", s4.rows, 1); chk("4 완성 가로", s4.view.w, 594); chk("4 완성 세로", s4.view.h, 297);
  // 5 총 매수 6장, 정사각형: 세로 용지 2×2(420×594 → 420)·3×2(630×594 → 594)·2×3(420×891 → 420) → 594mm가 가장 큼, 6장
  const s5 = lay({ paper: "a4", orient: "auto", margin: 0, overlap: 0, mode: "count", count: 6, fit: "fit", iw: 1000, ih: 1000 });
  chk("5 배열 6장 이내", s5.cols * s5.rows <= 6, true); chk("5 완성 가로", s5.view.w, 594); chk("5 매수", s5.sheets, 6);
  // 6 배열 직접 3×2 맞춤: A4 세로, 여백 0, 3000×2000px → 판 630×594, 배율 min(0.21, 0.297) = 0.21 → 630×420mm, 위아래 87mm씩 비움, 약 120.95 DPI
  const s6 = lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 3, rows: 2, fit: "fit", iw: 3000, ih: 2000 });
  chk("6 그림 가로", s6.img.w, 630); chk("6 그림 세로", s6.img.h, 420); chk("6 위 여백", s6.img.y, 87); chk("6 해상도", s6.dpi, 3000 / (630 / 25.4)); chk("6 매수", s6.sheets, 6);
  // 7 채움: A4 가로 2×1, 여백 0, 정사각형 1000px → 판 594×210, 배율 max(0.594, 0.21) → 594×594mm, 위로 192mm 넘침, 보이는 부분 594×210
  const s7 = lay({ paper: "a4", orient: "l", margin: 0, overlap: 0, mode: "grid", cols: 2, rows: 1, fit: "fill", iw: 1000, ih: 1000 });
  chk("7 그림 세로", s7.img.h, 594); chk("7 위 넘침", s7.img.y, -192); chk("7 완성 세로", s7.view.h, 210);
  // 8 빈 장 빼기: A4 세로 5×1 맞춤에 세로로 긴 그림(1000×3000px) → 판 1050×297, 그림 99×297mm 가운데 → 가운데 1장만 그림, 4장 빈 장
  const s8 = lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 5, rows: 1, fit: "fit", iw: 1000, ih: 3000 });
  chk("8 매수", s8.sheets, 1); chk("8 전체", s8.total, 5);
  // 9 겹침 이음매: A4 세로 여백 5, 겹침 10, 3×2 → 이웃한 장의 시작점 차이 = 인쇄 칸 − 겹침(가로 190, 세로 277), 판 = 3×200−2×10
  const s9 = lay({ paper: "a4", orient: "p", margin: 5, overlap: 10, mode: "grid", cols: 3, rows: 2, fit: "fit", iw: 3000, ih: 2000 });
  for (const t of s9.tiles) { chk(`9 ${t.label} 가로 시작`, t.x0, t.c * 190); chk(`9 ${t.label} 세로 시작`, t.y0, t.r * 277); }
  chk("9 판 가로", s9.W, 580); chk("9 판 세로", s9.H, 564); chk("9 위치 표시", s9.tiles[5].label, "나3");
  //   가1의 오른쪽 겹침(판 x 190~200)과 가2의 왼쪽(판 x 190~200)이 같은 그림 자리인지 PDF 좌표로 대조
  const r1 = SC.pageRects(s9, s9.tiles[0]), r2 = SC.pageRects(s9, s9.tiles[1]), K = 72 / 25.4;
  chk("9 이음매 그림 x 차이(pt)", r1.img.x - r2.img.x, 190 * K); chk("9 이음매 그림 y 같음", r1.img.y, r2.img.y);
  chk("9 겹침 선 x(pt)", r1.seams[0].x1, (5 + 200 - 10) * K); chk("9 겹침 선 = 다음 장 인쇄 칸 시작 + 190mm", r1.seams[0].x1 - r2.clip.x, 190 * K);
  // 10 쪽 크기 pt: A4 595.28×841.89, 레터 612×792, A3·A5·B4·B5(JIS) mm × 72 ÷ 25.4
  const PG = { a4: [595.2755905511812, 841.8897637795276], letter: [612, 792], a3: [841.8897637795276, 1190.5511811023623], a5: [419.5275590551181, 595.2755905511812], b4: [728.503937007874, 1031.8110236220473], b5: [515.9055118110236, 728.503937007874] };
  for (const [k, [w, h]] of Object.entries(PG)) { const L = lay({ paper: k, orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 1, rows: 1, fit: "fit", iw: 100, ih: 100 }); const pr = SC.pageRects(L, L.tiles[0]); chk(`10 ${k} 쪽 가로`, pr.pageW, w); chk(`10 ${k} 쪽 세로`, pr.pageH, h); }
  // 11 오류: 10장 넘는 크기, 겹침이 너무 큼, 여백이 너무 큼, 그림 없음
  chk("11 10장 넘음", SC.layout({ paper: "a5", orient: "p", margin: 0, overlap: 0, mode: "size", wCm: 200, iw: 1000, ih: 1000 }).err, "tooMany");
  chk("11 겹침 큼", SC.layout({ paper: "a4", orient: "p", margin: 0, overlap: 120, mode: "grid", cols: 2, rows: 2, iw: 10, ih: 10 }).err, "overlap");
  chk("11 여백 큼", SC.layout({ paper: "a5", orient: "p", margin: 60, overlap: 0, mode: "grid", cols: 2, rows: 2, iw: 10, ih: 10 }).err, "margin");
  chk("11 그림 없음", SC.layout({ paper: "a4", mode: "grid", cols: 1, rows: 1, iw: 0, ih: 10 }).err, "image");
  // 12 EXIF 방향 6(시계 방향 90°): 저장 화소 왼쪽 위(u 0, v 1) → 보이는 그림 오른쪽 위
  const M6 = SC.orientMatrix(6, { x: 10, y: 20, w: 300, h: 400 });
  chk("12 방향6 x", M6[0] * 0 + M6[2] * 1 + M6[4], 310); chk("12 방향6 y", M6[1] * 0 + M6[3] * 1 + M6[5], 420);
  // 13 미리보기에서 옮기기·키우기: 2배 확대 + 오른쪽 50mm → 그림 x = (판 − 2배 폭) ÷ 2 + 50, 판 밖으로 너무 옮기면 판 가운데 ± 절반에서 멈춤
  const s13 = lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 2, rows: 2, fit: "fit", iw: 1000, ih: 1000, adj: { zoom: 2, ox: 50, oy: 0 } });
  chk("13 확대 폭", s13.img.w, 840); chk("13 옮긴 x", s13.img.x, (420 - 840) / 2 + 50);
  chk("13 너무 옮김", lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 2, rows: 2, fit: "fit", iw: 1000, ih: 1000, adj: { zoom: 1, ox: 9999, oy: 0 } }).adj.ox, 210);
  chk("13 완성 크기 모드는 확대 무시", lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "size", wCm: 30, iw: 1000, ih: 1000, adj: { zoom: 3, ox: 0, oy: 0 } }).img.w, 300);
  // 14 P2-73b 손으로 맞추기: A4 세로 2×2 여백 0 맞춤, 1000×500px → 판 420×594, 기준 그림 420×210mm(가운데 y 192)
  const b0 = { paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "grid", cols: 2, rows: 2, fit: "fit", iw: 1000, ih: 500 };
  const L14 = lay(b0);
  chk("14 기준 그림 가로", L14.img.w, 420); chk("14 기준 그림 y", L14.img.y, 192);
  //   그림 자리 → adj → 다시 배치하면 같은 자리: 가로 556.5mm(132.5%), x −50, y 10 → zoom 1.325, ox = −50 − (420 − 556.5)/2 = 18.25, oy = 10 − (594 − 278.25)/2 = −147.875
  const a14 = SC.adjFromImg(L14, { x: -50, y: 10, w: 556.5 });
  chk("14 adj 배율", a14.zoom, 1.325); chk("14 adj ox", a14.ox, 18.25); chk("14 adj oy", a14.oy, -147.875);
  const L14b = lay({ ...b0, adj: a14 });
  chk("14 되돌린 x", L14b.img.x, -50); chk("14 되돌린 y", L14b.img.y, 10); chk("14 되돌린 세로", L14b.img.h, 278.25);
  //   한 점 고정 확대(두 손가락 가운데·휠 커서): 판 (300, 250)에서 1.5배 → 그 점의 그림 안 비율이 그대로
  const L14z = lay({ ...b0, adj: SC.zoomAt(L14, 1.5, 300, 250) });
  chk("14 고정점 확대 배율", L14z.adj.zoom, 1.5); chk("14 고정점 x 비율", (300 - L14z.img.x) / L14z.img.w, (300 - L14.img.x) / L14.img.w); chk("14 고정점 y 비율", (250 - L14z.img.y) / L14z.img.h, (250 - L14.img.y) / L14.img.h);
  chk("14 배율 상한 800%", SC.zoomAt(L14, 100, 0, 0).zoom, 8); chk("14 배율 하한 20%", SC.zoomAt(L14, 0.001, 0, 0).zoom, 0.2);
  //   모서리 손잡이: 오른쪽 아래(se)를 (420+42, 402+21)로 → 대각선 투영 1.1배, 왼쪽 위(0, 192) 고정
  const L14se = lay({ ...b0, adj: SC.resizeCorner(L14, "se", 462, 423) });
  chk("14 se 배율", L14se.adj.zoom, 1.1); chk("14 se 고정점 x", L14se.img.x, 0); chk("14 se 고정점 y", L14se.img.y, 192); chk("14 se 비율 유지", L14se.img.w / L14se.img.h, 2);
  //   왼쪽 위(nw)를 안쪽 (210, 297)로 → 투영 k = ((420−210)·420 + (402−297)·210) ÷ (420² + 210²) = 0.5, 오른쪽 아래(420, 402) 고정
  const L14nw = lay({ ...b0, adj: SC.resizeCorner(L14, "nw", 210, 297) });
  chk("14 nw 배율", L14nw.adj.zoom, 0.5); chk("14 nw 고정점 오른쪽", L14nw.img.x + L14nw.img.w, 420); chk("14 nw 고정점 아래", L14nw.img.y + L14nw.img.h, 402);
  //   화면에서 맞춘 자리 = PDF 자리: 가1 쪽의 그림 자리(pt) = 판 mm × 72/25.4, 나2 쪽은 인쇄 칸만큼 밀림
  const R14 = SC.pageRects(L14b, L14b.tiles[0]), R14d = SC.pageRects(L14b, L14b.tiles[3]);
  chk("14 PDF 가1 그림 x(pt)", R14.img.x, -50 * K); chk("14 PDF 가1 그림 가로(pt)", R14.img.w, 556.5 * K); chk("14 PDF 가1 그림 y(pt)", R14.img.y, (297 - 10 - 278.25) * K);
  chk("14 PDF 나2 그림 x(pt)", R14d.img.x, (-50 - 210) * K);
  // 15 P2-73c 중앙 맞추기: 14의 그림(132.5%, x −50, y 10, 556.5 × 278.25mm)을 배율 그대로 판(420×594) 가운데로
  //   둘 다: x = (420 − 556.5)/2 = −68.25, y = (594 − 278.25)/2 = 157.875 · 가로만: y 10 그대로 · 세로만: x −50 그대로
  const L15 = lay({ ...b0, adj: SC.centerAdj(L14b.adj) }), L15x = lay({ ...b0, adj: SC.centerAdj(L14b.adj, "x") }), L15y = lay({ ...b0, adj: SC.centerAdj(L14b.adj, "y") });
  chk("15 중앙 배율 그대로", L15.adj.zoom, 1.325); chk("15 중앙 그림 가로 그대로", L15.img.w, 556.5);
  chk("15 중앙 x", L15.img.x, -68.25); chk("15 중앙 y", L15.img.y, 157.875); chk("15 중앙 ox", L15.adj.ox, 0); chk("15 중앙 oy", L15.adj.oy, 0);
  chk("15 중앙 좌우 여유 같음", L15.img.x, L15.W - (L15.img.x + L15.img.w)); chk("15 중앙 위아래 여유 같음", L15.img.y, L15.H - (L15.img.y + L15.img.h));
  chk("15 가로만 x", L15x.img.x, -68.25); chk("15 가로만 y 그대로", L15x.img.y, 10); chk("15 가로만 배율", L15x.adj.zoom, 1.325);
  chk("15 세로만 x 그대로", L15y.img.x, -50); chk("15 세로만 y", L15y.img.y, 157.875); chk("15 세로만 배율", L15y.adj.zoom, 1.325);
  //   화면 = PDF: 가1 쪽 그림 자리(pt), 나2 쪽은 인쇄 칸(210·297)만큼 밀림
  const R15 = SC.pageRects(L15, L15.tiles[0]), R15d = SC.pageRects(L15, L15.tiles[3]);
  chk("15 PDF 가1 x(pt)", R15.img.x, -68.25 * K); chk("15 PDF 가1 y(pt)", R15.img.y, (297 - 157.875 - 278.25) * K); chk("15 PDF 가1 가로(pt)", R15.img.w, 556.5 * K);
  chk("15 PDF 나2 x(pt)", R15d.img.x, (-68.25 - 210) * K); chk("15 PDF 나2 y(pt)", R15d.img.y, (297 - (157.875 - 297) - 278.25) * K);
  //   완성 크기 모드(크기 고정)·이미 가운데·빈 값도 안전
  const L15s = lay({ paper: "a4", orient: "p", margin: 0, overlap: 0, mode: "size", wCm: 30, iw: 1000, ih: 1000, adj: SC.centerAdj({ zoom: 1, ox: 40, oy: -25 }) });
  chk("15 완성 크기 모드 중앙 x", L15s.img.x, (L15s.W - 300) / 2); chk("15 완성 크기 모드 중앙 y", L15s.img.y, (L15s.H - 300) / 2);
  chk("15 이미 가운데", SC.centerAdj({ zoom: 2, ox: 0, oy: 0 }).zoom, 2); chk("15 빈 값", SC.centerAdj(null).zoom, 1);
  console.log(`✔ P2-73 이미지 분할 인쇄: 배열·쪽 크기·이음매 계산 대조 ${nChk}건 통과`);
}
const SP_OPT = (vals, sel, fmt = (v) => v) => vals.map((v) => `<option value="${v}"${v === sel ? " selected" : ""}>${fmt(v)}</option>`).join("");
const SP_PAPER = { a4: "A4 (210×297mm)", a3: "A3 (297×420mm)", a5: "A5 (148×210mm)", b4: "B4 JIS (257×364mm)", b5: "B5 JIS (182×257mm)", letter: "레터 (216×279mm)" };
utilPage(utilById.splitprint, `${dropHtml({ accept: ".jpg,.jpeg,.png,.webp,.heic,.heif,image/jpeg,image/png,image/webp,image/heic,image/heif", label: "나눠 인쇄할 그림을 넣어 주세요", limit: "JPG·PNG·WEBP 1장 · 50MB까지 · Ctrl+V로 붙여 넣기 · HEIC는 사파리에서" })}
${tkTail("")}
<div class="sp" hidden>
  <div class="sp-file"><p class="sp-fname" aria-live="polite"></p><button type="button" class="btn ghost" data-other>다른 그림</button></div>
  <div class="sp-main">
    <div class="sp-set">
      <h2 class="sp-h"><span>1</span>용지와 매수</h2>
      <div class="tk-opts sp-opts">
        <div class="row2">
          <label>용지<select name="paper">${Object.entries(SP_PAPER).map(([k, v]) => `<option value="${k}"${k === "a4" ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          <label>용지 방향<select name="orient"><option value="p" selected>세로</option><option value="l">가로</option><option value="auto">자동 (장 수 적은 쪽)</option></select></label>
        </div>
        <fieldset class="seg"><legend>나누는 방법</legend><label><input type="radio" name="mode" value="grid" checked><span>장 수 정하기</span></label><label><input type="radio" name="mode" value="size"><span>완성 크기</span></label><label><input type="radio" name="mode" value="count"><span>총 매수</span></label></fieldset>
        <div class="row2 sp-pane" data-pane="grid"><label>가로 (열)<select name="cols">${SP_OPT([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2, (v) => `${v}장`)}</select></label><label>세로 (행)<select name="rows">${SP_OPT([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2, (v) => `${v}장`)}</select></label></div>
        <div class="sp-pane" data-pane="size" hidden><div class="row2"><label>완성 가로 (cm)<input name="wcm" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 60"></label><label>완성 세로 (cm)<input name="hcm" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 40"></label></div><p class="hint">한쪽만 넣으면 다른 쪽은 그림 비율대로 맞추고, 그 크기를 덮는 가장 적은 장 수를 계산해요.</p></div>
        <div class="sp-pane" data-pane="count" hidden><label>총 매수 (장, 100장까지)<input name="count" type="text" inputmode="numeric" autocomplete="off" value="4"></label><p class="hint">이 장 수 안에서 그림이 가장 크게 나오는 배열을 골라요.</p></div>
        <fieldset class="seg sp-fit"><legend>그림 맞추기</legend><label><input type="radio" name="fit" value="fit" checked><span>전체 보이기</span></label><label><input type="radio" name="fit" value="fill"><span>꽉 채우기 (가장자리 잘림)</span></label></fieldset>
        <h2 class="sp-h"><span>2</span>여백과 붙이기</h2>
        <fieldset class="seg"><legend>여백 (종이의 흰 테두리)</legend><label><input type="radio" name="mg" value="0"><span>없음</span></label><label><input type="radio" name="mg" value="5" checked><span>5mm</span></label><label><input type="radio" name="mg" value="10"><span>10mm</span></label><label><input type="radio" name="mg" value="c"><span>직접</span></label></fieldset>
        <label class="sp-mcustom" hidden>여백 (mm, 0~30)<input name="mmm" type="text" inputmode="decimal" autocomplete="off" value="5"></label>
        <p class="hint sp-mnote">가정용 프린터는 대부분 용지 가장자리 3~5mm를 인쇄하지 못해요. 「여백 없음」은 「테두리 없는 인쇄」를 지원하는 프린터에서만 그대로 나오고, 다른 프린터는 가장자리가 빠지거나 크기가 줄어요.</p>
        <label>겹침 (풀칠 여유, 빗금 띠)<select name="overlap">${SP_OPT([0, 3, 5, 10, 15, 20], 0, (v) => (v ? `${v}mm` : "없음 (맞대어 붙이기)"))}</select></label>
        <div class="sp-checks"><label class="check"><input type="checkbox" name="labels" checked> 위치 표시 (가1·가2…)</label><label class="check"><input type="checkbox" name="marks" checked> 자르는 선·겹침 선</label></div>
      </div>
    </div>
    <div class="sp-view">
      <h2 class="sp-h pv-h">저장될 모양 미리보기</h2>
      ${pvSafe((PV.splitprint = { limit: "가로·세로 10장씩, 총 100장까지", lost: "가정용 프린터는 종이 가장자리 3~5mm를 못 찍어요. 인쇄 창에서 「실제 크기」(100%)를 골라야 이음매가 맞아요." }).limit)}
      <div class="sp-head">
        <p class="sp-big" aria-live="polite"><span class="sp-k">완성 크기</span><b class="sp-cm"></b><span class="sp-line"></span></p>
        <canvas class="sp-scale" role="img" aria-label="크기 비교" width="1" height="1"></canvas>
      </div>
      <fieldset class="seg sp-views" aria-label="미리보기 방식"><label><input type="radio" name="view" value="paper" checked><span>종이로 보기</span></label><label><input type="radio" name="view" value="joined"><span>붙였을 때</span></label><label><input type="radio" name="view" value="one"><span>한 장씩</span></label></fieldset>
      <div class="sp-stage">
        <div class="sp-cvwrap"><canvas class="sp-canvas" tabindex="0" role="img" aria-label="미리보기" width="1" height="1"></canvas><div class="sp-box" aria-hidden="true" hidden><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div>
        <p class="sp-read" aria-live="polite"><span></span> <span></span></p>
        <div class="sp-zoom" role="group" aria-label="그림 크기 조절"><button type="button" class="btn ghost" data-zout aria-label="그림 1% 작게 (길게 누르면 계속)">−</button><input type="range" name="zr" class="sp-zr" min="0" max="1000" step="1" value="500" aria-label="그림 크기 (20~800%)"><button type="button" class="btn ghost" data-zin aria-label="그림 1% 크게 (길게 누르면 계속)">+</button><label class="sp-zn"><span class="sr">그림 크기 (%)</span><input name="zn" type="text" inputmode="decimal" autocomplete="off" value="100.0"><span aria-hidden="true">%</span></label></div>
        <div class="sp-tools"><button type="button" class="btn ghost" data-center>처음 위치로</button><span class="sp-mid" role="group" aria-label="중앙 맞추기 (크기는 그대로)"><button type="button" class="btn ghost" data-mid title="크기는 그대로 두고 그림을 가운데로 (C)" aria-keyshortcuts="C">중앙 맞추기</button><button type="button" class="btn ghost sp-mid-i" data-mid="x" title="가로만 가운데로" aria-label="가로만 가운데로"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M10 2v16" stroke-dasharray="2 2"/><path d="M1 10h6M4.5 7.5 7 10l-2.5 2.5M19 10h-6M15.5 7.5 13 10l2.5 2.5"/></svg><span class="sp-mid-t" aria-hidden="true">가로만</span></button><button type="button" class="btn ghost sp-mid-i" data-mid="y" title="세로만 가운데로" aria-label="세로만 가운데로"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M2 10h16" stroke-dasharray="2 2"/><path d="M10 1v6M7.5 4.5 10 7l2.5-2.5M10 19v-6M7.5 15.5 10 13l2.5 2.5"/></svg><span class="sp-mid-t" aria-hidden="true">세로만</span></button></span><p class="hint sp-move-hint" aria-live="polite"></p></div>
      </div>
      <div class="sp-one" hidden>
        <div class="sp-one-top"><button type="button" class="btn ghost" data-prev>◀ 이전 장</button><b class="sp-one-name" aria-live="polite"></b><button type="button" class="btn ghost" data-next>다음 장 ▶</button></div>
        <div class="sp-one-body"><canvas class="sp-sheet" role="img" width="1" height="1"></canvas><div class="sp-mapbox"><canvas class="sp-map" role="img" width="1" height="1"></canvas><span class="hint">전체에서 이 장의 자리</span></div></div>
        <ol class="sp-thumbs" aria-label="장 목록"></ol>
        <div class="sp-tsave">${fnameField("sp-tname", "이미지-r1c1", "png")}<button type="button" class="btn" data-tile data-dl-for="sp-tname">이 장 이미지 저장</button></div>
      </div>
      <p class="sp-err tk-msg" role="alert" hidden></p>
      <div class="sp-alerts" aria-live="polite"></div>
      <label class="check sp-edge"><input type="checkbox" name="edge"> 프린터가 못 찍는 가장자리(약 4mm) 회색으로 보기</label>
      <p class="sp-sum hint"></p>
      <p class="hint sp-legend"><span class="sp-lg-h" aria-hidden="true"></span> 빗금 = 이웃 장과 겹쳐 찍히는 띠 · 점선 = 이음선·인쇄 칸 · 장을 누르면 크게 보여요.</p>
      ${pvLost(PV.splitprint.lost)}
    </div>
  </div>
  <section class="sp-final" aria-labelledby="sp-final-h">
    <h2 class="sp-h" id="sp-final-h"><span>3</span>인쇄 전 확인</h2>
    <div class="sp-final-grid">
      <figure class="sp-dialog" aria-label="인쇄 창 설정 예시">
        <div class="sp-dlg" aria-hidden="true">
          <div class="sp-dlg-t">인쇄</div>
          <div class="sp-dlg-r"><span>대상</span><i>우리 집 프린터</i></div>
          <div class="sp-dlg-r"><span>용지 크기</span><i class="sp-dlg-paper">A4</i></div>
          <div class="sp-dlg-r ok"><span>배율</span><i>실제 크기 (100%) ✓</i></div>
          <div class="sp-dlg-r no"><span></span><i>페이지에 맞추기 ✕</i></div>
        </div>
        <figcaption><b>「실제 크기」(배율 100%)로 인쇄하세요.</b> 크롬·엣지는 인쇄 창의 「설정 더보기 → 배율」, 윈도우·아크로뱃 인쇄 창은 「크기 조정 → 실제 크기」예요. 「페이지에 맞추기」를 고르면 몇 % 줄어서 이음매가 어긋나요.</figcaption>
      </figure>
      <figure class="sp-order">
        <canvas class="sp-order-cv" role="img" width="1" height="1"></canvas>
        <figcaption><b>붙이는 순서 (조립도)</b><ol class="sp-order-list"></ol></figcaption>
      </figure>
    </div>
    <label class="check"><input type="checkbox" name="guide"> 조립도를 PDF 첫 쪽에 넣기</label>
    ${fnameField("sp-fname", "이미지-분할-A4-2x2", "pdf")}
    <div class="sp-actions tk-acts"><button type="button" class="btn big" data-save data-dl-for="sp-fname">PDF 내려받기</button><button type="button" class="btn ghost" data-print>바로 인쇄</button></div>
    <details class="sp-tiles">
      <summary>나눈 조각을 이미지 파일로 받기 (PNG·JPG, zip)</summary>
      <div class="sp-tiles-in">
        <fieldset class="seg"><legend>담을 내용</legend><label><input type="radio" name="tkind" value="piece" checked><span>조각만 (그림 부분)</span></label><label><input type="radio" name="tkind" value="print"><span>인쇄용 (종이 크기)</span></label></fieldset>
        <p class="hint">「조각만」은 원본 화소를 그대로 잘라 담고(겹침 포함), 「인쇄용」은 종이 크기 그대로 여백·표시까지 담고 해상도(DPI)를 기록해요. 어느 쪽도 그림을 다시 늘리거나 줄이지 않아요.</p>
        <fieldset class="seg"><legend>형식</legend><label><input type="radio" name="tfmt" value="png" checked><span>PNG (손실 없음)</span></label><label><input type="radio" name="tfmt" value="jpg"><span>JPG (용량 작음)</span></label></fieldset>
        ${fnameField("sp-zname", "이미지-분할-2x2", "zip")}
        <button type="button" class="btn" data-zip data-dl-for="sp-zname">조각 이미지 zip 내려받기</button>
        <p class="hint">한 장만 받으려면 위 미리보기에서 「한 장씩」을 누르고 「이 장 이미지 저장」을 쓰세요.</p>
      </div>
    </details>
  </section>
</div>`, { scripts: ["split-calc.js", "t-splitprint.js"], csp: CSP.replace(`frame-src ${GDOM}`, `frame-src 'self' blob: ${GDOM}`) }); // P2-73 바로 인쇄: 만든 PDF(blob)를 숨은 틀에 열어 인쇄

// P2-47 HEIC JPG 변환: 여러 장 넣기 → 화질·크기·사진 정보 고르기 → 한꺼번에 변환(진행률) → 하나씩 받기 + zip
// 엔진(libheif, LGPL-3.0)은 브라우저가 HEIC를 직접 못 열 때만 첫 변환 순간에 작업자(t-heic-worker.js)가 받음. zip은 fflate(MIT) 무압축
utilPage(utilById.heic, `${dropHtml({ accept: ".heic,.heif,.hif,.jpg,.jpeg,image/heic,image/heif,image/heic-sequence,image/heif-sequence,image/jpeg", multiple: true, label: "JPG로 바꿀 HEIC 사진을 넣어 주세요", limit: "HEIC·HEIF · 장당 50MB · 50장까지 · 여러 장을 한꺼번에" })}
<p class="hint hc-first">처음 한 번은 HEIC 변환 엔진(약 1.6MB)을 받아요. 페이지를 열 때가 아니라 변환을 시작할 때 받고, HEIC를 직접 여는 브라우저(아이폰·맥 사파리 등)에서는 받지 않아요.</p>
<ul class="flist" hidden></ul>
<div class="tk-opts hc-opts" hidden>
  <fieldset class="seg"><legend>화질</legend>
    <label><input type="radio" name="q" value="high" checked><span>높음</span></label><label><input type="radio" name="q" value="mid"><span>보통</span></label><label><input type="radio" name="q" value="low"><span>작게</span></label>
  </fieldset>
  <label>긴 변 크기 제한<select name="maxside"><option value="0" selected>원본 그대로</option><option value="4032">4032px</option><option value="3000">3000px</option><option value="2048">2048px</option><option value="1600">1600px</option><option value="1280">1280px</option></select></label>
  <div class="hc-meta"><label class="check"><input type="checkbox" name="nogps" checked> 위치 정보(GPS) 지우기</label><label class="check"><input type="checkbox" name="keepinfo"> 촬영 날짜·기기 정보 남기기</label><p class="hint hc-meta-hint" aria-live="polite"></p></div>
</div>
${tkTail("JPG로 바꾸기")}
<p class="hint hc-lic">HEIC 변환 엔진: libheif · libde265 (LGPL-3.0, 고치지 않은 공식 배포본) · <a href="${u("/licenses/")}#libheif">오픈소스 고지·소스 코드</a></p>`, { vendor: ["fflate.min.js"], scripts: ["t-heic.js"] });

// P2-48 QR코드 생성기: 종류 고르기 → 내용 넣기 → 바로 미리보기 → 꾸미기(색·여백·로고) → PNG·SVG 저장·이미지 복사 → (와이파이) A6 안내 카드 인쇄
// 부호화는 qrcode-generator(MIT)를 vendor에 그대로 둠. 입력값·로고는 브라우저 안에서만 씀
// P2-50 SOXL·TQQQ·KORU 주가 예측: 데이터(src/assets/data/stock-*.json, scripts/update-prices.mjs)를 빌드 때 읽어 범위·기준일만 표기. 문제의 날짜는 답한 뒤 t-stock.js가 공개
const STOCK = ["SOXL", "TQQQ", "KORU"].map((t) => {
  const f = path.join(ROOT, "src", "assets", "data", `stock-${t.toLowerCase()}.json`);
  if (!fs.existsSync(f)) throw new Error(`P2-50 ${f} 없음 — node scripts/update-prices.mjs`);
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  // P2-50c 정수 열 형식(v2): 종가 차분·시가/고가/저가 오프셋을 풀어 모두 양수인지, 고가 ≥ 시가·종가 ≥ 저가인지 확인
  if (j.v !== 2 || ["c", "o", "h", "l"].some((x) => j[x].length !== j.g.length + 1) || j.h.some((x) => x < 0) || j.l.some((x) => x < 0)) throw new Error(`P2-50 ${t} 데이터 형식 이상`);
  { let ci = 0; for (let i = 0; i < j.c.length; i++) { ci += j.c[i]; if (!(ci > 0) || !(ci + j.o[i] > 0) || !(Math.min(ci, ci + j.o[i]) - j.l[i] > 0)) throw new Error(`P2-50 ${t} ${i}번째 가격 이상`); } }
  return { t, n: j.c.length, d0: j.d0, asOf: j.asOf, src: j.src, basis: j.basis };
});
const STOCK_NAME = { SOXL: "반도체 3배", TQQQ: "나스닥100 3배", KORU: "한국 3배" };
// P2-50b 차트를 canvas → 사이트 스타일 SVG(.sq-svg)로 바꾸고, 결과 도장(.sq-stamp) 자리를 둠
// P2-50d .sq-chips는 차트 위 일반 줄(겹침 없음), 공개 결과 칩도 여기에
// P2-50f 시작 화면에 「±5% 이상 변동만 출제」 안내(.sq-rule)
// P2-50e 차트 아래 색 범례 한 줄(.sq-legend): 종가(파랑)·최고(빨강)·최저(초록)·기준가(검정)
// P2-50c 봉 종류·RSI 칩(.sq-chips)과 RSI(14) 패널(.sq-rsi) 자리 추가, 모드 「3개월 → 일주일(5거래일) 뒤」(w1) 추가
utilPage(utilById.stockquiz, `<div class="sq">
  <div class="sq-start">
    <p class="sq-warn" role="note">${esc(STOCK_WARN)}</p>
    <fieldset class="seg"><legend>종목</legend>${STOCK.map((x, i) => `<label><input type="radio" name="tk" value="${x.t}"${i ? "" : " checked"}><span>${x.t} <small>${STOCK_NAME[x.t]}</small></span></label>`).join("")}<label><input type="radio" name="tk" value="MIX"><span>섞어서</span></label></fieldset>
    <fieldset class="seg"><legend>보여 줄 차트 → 맞힐 때</legend><label><input type="radio" name="mode" value="m1" checked><span>1개월 → 다음 거래일</span></label><label><input type="radio" name="mode" value="m3"><span>3개월 → 다음 거래일</span></label><label><input type="radio" name="mode" value="w1"><span>3개월 → 일주일 뒤</span></label><label><input type="radio" name="mode" value="y1"><span>1년 → 한 달 뒤</span></label></fieldset>
    <fieldset class="seg"><legend>질문</legend><label><input type="radio" name="kind" value="ud" checked><span>오를까 내릴까</span></label><label><input type="radio" name="kind" value="th"><span>$○○ 이상일까</span></label></fieldset>
    <p class="hint sq-rule">정답이 뚜렷하도록 정답 시점 종가가 마지막 날 종가보다 <b>±5% 이상</b> 움직인 경우만 문제로 나와요. 오르는 문제와 내리는 문제가 고르게 섞여 나와요.</p>
    <button class="btn big" type="button" data-start>10문제 시작</button>
    <p class="tk-msg sq-msg" role="alert" hidden></p>
    <p class="hint sq-src">가격: ${esc(STOCK[0].src)} 일봉 ${esc(STOCK[0].basis)} · 기준일 ${esc(STOCK.map((x) => x.asOf).sort()[0])} · ${STOCK.map((x) => `${x.t} ${x.d0.slice(0, 4)}년 상장 이후 ${x.n.toLocaleString("ko-KR")}거래일`).join(", ")}. 문제의 실제 날짜는 답한 뒤에 공개해요.</p>
  </div>
  <div class="sq-play" hidden>
    <div class="sq-top"><span class="sq-no">1 / 10</span><b class="sq-tk">SOXL</b><span class="sq-score">맞힌 개수 0</span></div>
    <p class="sq-look hint"></p>
    <div class="sq-chart"><div class="sq-chips"></div><svg class="sq-svg" role="img" aria-label="종가 차트" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-legend" aria-hidden="true"></div><svg class="sq-rsi" role="img" aria-label="RSI(14)" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-stamp" aria-hidden="true" hidden></div></div>
    <p class="sq-q" aria-live="polite"></p>
    <div class="sq-ans"></div>
    <div class="sq-reveal" aria-live="polite" hidden></div>
    <div class="sq-nav"><button type="button" class="btn big" data-next hidden>다음 문제 ›</button><button type="button" class="btn ghost sq-quit" data-quit>그만하기</button></div>
  </div>
  <div class="sq-result" hidden>
    <div class="sq-res-head"></div>
    <p class="sq-warn" role="note">${esc(STOCK_WARN)}</p>
    <div class="sq-bt"></div>
    <div class="sq-tablewrap"><table class="sq-table"><caption>문제별 실제 날짜와 결과</caption><thead><tr><th>#</th><th>종목</th><th>실제 날짜</th><th>내 답</th><th>정답</th><th>사서 팔았다면</th><th>구간 보유</th></tr></thead><tbody></tbody></table></div>
    <div class="sq-again"><button type="button" class="btn big" data-again>같은 설정으로 10문제 더</button><button type="button" class="btn ghost" data-setup>설정 바꾸기</button><button type="button" class="btn ghost" data-copy>결과 복사</button></div>
  </div>
</div>`, { scripts: ["t-stock.js"], fileTool: false });

// P2-51 물타기 계산기(평단가 계산): 계산식은 src/assets/avg-calc.js 한 벌(화면 t-avg.js와 아래 예시 표가 같은 파일을 vm으로 씀)
// 흐름: 보유(평단·수량) + 추가 매수 여러 줄 → 새 평단·총 수량·총 투자금·평가손익 → 한 줄 복사 → 다음 툴 / 역계산 탭: 목표 평단·현재가 → 필요 수량·금액
// 예시 표의 값은 손계산 값과 빌드 때 대조하고, 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "avg-calc.js"), "utf8"), ctx);
  const AC = ctx.AVGCALC;
  const nf = (n, a, b) => Math.abs(n).toLocaleString("ko-KR", { minimumFractionDigits: a, maximumFractionDigits: b });
  const sg = (n, plus) => (n < 0 ? "−" : plus && n > 0 ? "+" : "");
  const usdP = (n) => `$${nf(n, 2, 4)}`, usdM = (n, p) => `${sg(n, p)}$${nf(n, 2, 2)}`;
  const krwP = (n) => `${nf(n, 0, 2)}원`, krwM = (n, p) => `${sg(n, p)}${nf(Math.round(n), 0, 0)}원`;
  const pc = (r) => `${sg(r, true)}${nf(r * 100, 2, 2)}%`;
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!near(got, want)) throw new Error(`P2-51 예시 「${name}」 계산 불일치: ${got} ≠ 손계산 ${want}`); };
  // 손계산 값(want)은 업무보고 P2-51 대조 표와 같음
  const f1 = AC.forward({ avg: 50, qty: 10, buys: [{ p: 30, q: 10 }], cur: 35 });
  chk("예시1 평단", f1.avg, 40); chk("예시1 손익", f1.pnl, -100); chk("예시1 수익률", f1.rate, -0.125);
  const f2 = AC.forward({ avg: 70000, qty: 30, buys: [{ p: 60000, q: 20 }, { p: 50000, q: 30 }], cur: 55000 });
  chk("예시2 평단", f2.avg, 60000); chk("예시2 투자금", f2.cost, 4800000); chk("예시2 손익", f2.pnl, -400000);
  const f3 = AC.forward({ avg: 60.25, qty: 2.5, buys: [{ p: 45.1, q: 1.2345 }], cur: 50 });
  chk("예시3 투자금", f3.cost, 206.30095); chk("예시3 평단", f3.avg, 206.30095 / 3.7345);
  const r1 = AC.reverse({ avg: 50, qty: 10, target: 40, cur: 30 });
  chk("역계산1 수량", r1.n, 10); chk("역계산1 금액", r1.amt, 300); chk("역계산1 평단", r1.avg, 40);
  const r2 = AC.reverse({ avg: 80000, qty: 15, target: 70000, cur: 62000 });
  chk("역계산2 계산값", r2.exact, 18.75); chk("역계산2 수량", r2.n, 19); chk("역계산2 금액", r2.amt, 1178000); chk("역계산2 평단", r2.avg, 2378000 / 34);
  const r2f = AC.reverse({ avg: 80000, qty: 15, target: 70000, cur: 62000, frac: true });
  chk("역계산2 소수 수량", r2f.n, 18.75); chk("역계산2 소수 평단", r2f.avg, 70000);
  const r3 = AC.reverse({ avg: 80000, qty: 15, target: 70000, cur: 72000 });
  if (r3.err !== "impossible") throw new Error("P2-51 예시 「역계산3 불가」 판정 불일치");
  const EXR = [
    ["달러 · 1번 물타기", "$50 × 10주 + $30 × 10주, 현재가 $35", `(500 + 300) ÷ 20 = <b>${usdP(f1.avg)}</b>`, `총 20주 · ${usdM(f1.cost)} · 현재가 기준 ${usdM(f1.pnl, true)} (${pc(f1.rate)})`],
    ["원화 · 2번 물타기", "70,000원 × 30주 + 60,000원 × 20주 + 50,000원 × 30주, 현재가 55,000원", `4,800,000 ÷ 80 = <b>${krwP(f2.avg)}</b>`, `총 80주 · ${krwM(f2.cost)} · 현재가 기준 ${krwM(f2.pnl, true)} (${pc(f2.rate)})`],
    ["달러 · 소수 주식", "$60.25 × 2.5주 + $45.10 × 1.2345주, 현재가 $50", `206.30095 ÷ 3.7345 = <b>${usdP(f3.avg)}</b>`, `총 3.7345주 · ${usdM(f3.cost)} · 현재가 기준 ${usdM(f3.pnl, true)} (${pc(f3.rate)})`],
    ["역계산 · 달러", "평단 $50 × 10주 → 목표 평단 $40, 현재가 $30", `10 × (50 − 40) ÷ (40 − 30) = <b>${nf(r1.n, 0, 4)}주</b>`, `필요 금액 ${usdM(r1.amt)} · 산 뒤 평단 ${usdP(r1.avg)}`],
    ["역계산 · 원화", "평단 80,000원 × 15주 → 목표 평단 70,000원, 현재가 62,000원", `15 × 10,000 ÷ 8,000 = 18.75주 → 정수로 올려 <b>${r2.n}주</b>`, `필요 금액 ${krwM(r2.amt)} · 산 뒤 평단 ${krwP(r2.avg)} (소수 주식이면 18.75주 · ${krwM(r2f.amt)} · 평단 ${krwP(r2f.avg)})`],
    ["역계산 · 불가능", "평단 80,000원 × 15주 → 목표 평단 70,000원, 현재가 72,000원", "<b>불가능</b>", "현재가가 목표 평단보다 높으면 아무리 사도 평단이 목표까지 내려가지 않아요"],
  ];
  const AVG_WARN = "계산 결과는 참고용이에요. 투자 권유나 매수 추천이 아니에요. 물타기는 손실을 없애는 방법이 아니라 같은 종목에 돈을 더 넣는 일이라, 주가가 더 내리면 손실 금액도 커져요. 레버리지 ETF는 특히 위험이 커요.";
  utilPage(utilById.avgdown, `<div class="avg">
<form class="dd-form pay-form avg-form" autocomplete="off" novalidate>
  <fieldset class="seg avg-mode"><legend>무엇을 계산할까요?</legend><label><input type="radio" name="mode" value="fwd" checked><span>물타기 평단 계산</span></label><label><input type="radio" name="mode" value="rev"><span>목표 평단 역계산</span></label></fieldset>
  <div class="avg-opts"><fieldset class="seg avg-unit"><legend>단위</legend><label><input type="radio" name="unit" value="krw" checked><span>원 (₩)</span></label><label><input type="radio" name="unit" value="usd"><span>달러 ($)</span></label></fieldset>
  <label class="check avg-frac"><input type="checkbox" name="frac"> 소수점 수량 허용 (소수 주식)</label></div>
  <div class="row2 avg-hold">
    <label><span>지금 평단 <i data-u></i></span><input name="avg" type="text" inputmode="decimal" autocomplete="off" data-ph="70,000|50.00"></label>
    <label><span>보유 수량</span><input name="qty" type="text" inputmode="numeric" autocomplete="off" data-qty></label>
  </div>
  <div data-pane="fwd">
    <p class="avg-sub"><b>추가 매수</b> <small class="hint">가격과 수량을 줄마다 넣으세요</small></p>
    <ol class="avg-rows"></ol>
    <button type="button" class="btn ghost avg-add" data-add>+ 매수 줄 추가</button>
  </div>
  <div class="row2" data-pane="rev" hidden>
    <label><span>목표 평단 <i data-u></i></span><input name="target" type="text" inputmode="decimal" autocomplete="off" data-ph="65,000|40.00"></label>
    <label><span>현재가 (살 가격) <i data-u></i></span><input name="rcur" type="text" inputmode="decimal" autocomplete="off" data-ph="55,000|30.00"></label>
  </div>
  <label class="avg-cur-label"><span>현재가 <i data-u></i> <small class="hint">(선택) 넣으면 평가손익·수익률까지</small></span><input name="cur" type="text" inputmode="decimal" autocomplete="off" data-ph="55,000|35.00"></label>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-reset>모두 지우기</button></div>
</form>
<div class="dd-result pay-result avg-result" aria-live="polite"></div>
<div class="avg-chart" hidden><svg class="avg-svg" role="img" aria-label="가격 비교" xmlns="http://www.w3.org/2000/svg"></svg></div>
<p class="sq-warn" role="note">${esc(AVG_WARN)}</p>
</div>`, {
    scripts: ["avg-calc.js", "t-avg.js"], fileTool: false,
    after: `<h2 class="dd-h">평단가 계산 예시 (손계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${r[0]}</th><td>${esc(r[1])}</td><td>${r[2]}</td><td>${esc(r[3])}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">새 평단 = (지금 평단 × 보유 수량 + Σ 추가 매수 가격 × 수량) ÷ 총 수량. 필요 수량 = 보유 수량 × (지금 평단 − 목표 평단) ÷ (목표 평단 − 현재가). 수수료·세금·환율은 넣지 않았어요.</p>`
  });
}

// P2-52 SOXL·TQQQ·KORU 적립식 백테스트: 계산식은 src/assets/dca-calc.js 한 벌(화면 t-dca.js와 아래 대조가 같은 파일을 vm으로 씀). 가격은 P2-50 데이터(STOCK)
// 흐름: 종목(하나·3개 비교)·시작/끝 연월·매달 투자금(원은 고정 환율 1개) → 평가액·투자금·수익률·연환산(XIRR)·MDD → 자산 곡선 vs 누적 투자금 → 거치식 비교 → 연도별 표 → 한 줄 복사
// 빌드 때 ① 손계산 2건 ② 실제 데이터 5건을 파이썬 독립 계산(scripts/dca-verify.py) 값과 대조하고, 다르면 빌드를 멈춤.
// 실제 데이터 구간은 모두 기준일보다 앞이라 데이터를 갱신해도 값이 그대로(분할이 새로 생겨도 비율·금액은 그대로)
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "dca-calc.js"), "utf8"), ctx);
  const DC = ctx.DCACALC;
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!(got === want || near(got, want))) throw new Error(`P2-52 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const mk = (rows) => ({ d: rows.map((r) => r[0]), c: rows.map((r) => r[1]), dn: rows.map((r) => Date.parse(r[0] + "T00:00:00Z") / 864e5) });
  // 손계산 1: 1~3월 매달 $100, 첫 거래일 종가 $10·$5·$10 → 10 + 20 + 10 = 40주, 마지막 날 $12 → $480(+60%). 평가액 100→80(−20%), 150→120(−20%) → MDD −20%, 가장 나빴을 때 120÷200 = −40%. 거치식 $300÷$10 = 30주 → $360(+20%), 바닥 $120 → MDD −60%
  const h1 = DC.run(mk([["2020-01-02", 10], ["2020-01-15", 8], ["2020-02-03", 5], ["2020-02-20", 4], ["2020-03-02", 10], ["2020-03-31", 12]]), { start: "2020-01", end: "2020-03", amt: 100 });
  chk("손계산1 매수 횟수", h1.n, 3); chk("손계산1 주식 수", h1.shares, 40); chk("손계산1 평가액", h1.value, 480); chk("손계산1 수익률", h1.rate, 0.6); chk("손계산1 MDD", h1.mdd, -0.2); chk("손계산1 최저", h1.low, -0.4);
  chk("손계산1 거치식 평가액", h1.lump.value, 360); chk("손계산1 거치식 MDD", h1.lump.mdd, -0.6);
  if (h1.irr !== null) throw new Error("P2-52 손계산1: 1년 미만인데 연환산 값이 나옴");
  // 손계산 2: 2021-01-04 $10, 2023-01-04 $14.4(730일)에 $100씩 → (10 + 6.9444주) × 14.4 = $244(+22%). 현금흐름 −100(0일), −100(730일), +244(730일) → (1+r)² = 1.44 → 연환산 20%. 거치식 $200 → $288, CAGR 1.44^(1/2) − 1 = 20%
  const h2 = DC.run(mk([["2021-01-04", 10], ["2023-01-04", 14.4]]), { start: "2021-01", end: "2023-01", amt: 100 });
  chk("손계산2 평가액", h2.value, 244); chk("손계산2 수익률", h2.rate, 0.22); chk("손계산2 연환산", h2.irr, 0.2); chk("손계산2 거치식", h2.lump.value, 288); chk("손계산2 CAGR", h2.lump.cagr, 0.2);
  // 실제 데이터: 파이썬 독립 계산 값(scripts/dca-verify.py 출력, 2026-11-10)
  const PY = [
    ["TQQQ", "2016-01", "2020-12", 100, { first: "2016-01-04", last: "2020-12-31", n: 60, inv: 6000, value: 29101.445504751246, rate: 3.8502409174585406, irr: 0.6771386748772813, mdd: -0.6969203542179192, low: -0.28062244186625507, lval: 61023.093447905485, lrate: 9.170515574650913, cagr: 0.5910712326945822, lmdd: -0.6992241233271218 }],
    ["SOXL", "2020-01", "2024-12", 500, { first: "2020-01-02", last: "2024-12-31", n: 60, inv: 30000, value: 39885.80387646176, rate: 0.3295267958820587, irr: 0.11330404706105085, mdd: -0.8675807313949816, low: -0.7480896810035591, lval: 42093.094944512944, lrate: 0.4031031648170982, cagr: 0.0700841240607275, lmdd: -0.905055487053021 }],
    ["KORU", "2013-04", "2025-12", 100, { first: "2013-04-10", last: "2025-12-31", n: 153, inv: 15300, value: 18223.323126480198, rate: 0.19106687101177755, irr: 0.026853021580189006, mdd: -0.9009503138975044, low: -0.8547706735315592, lval: 6516.493902439025, lrate: -0.5740853658536584, cagr: -0.06482843274210237, lmdd: -0.9614413177762525 }],
    ["SOXL", "2015-01", "2025-12", 100, { first: "2015-01-02", last: "2025-12-31", n: 132, inv: 13200, value: 84437.08083416882, rate: 5.396748548043092, irr: 0.31241374485396883, mdd: -0.9024623688810212, low: -0.48501727655615834, lval: 246883.23246707013, lrate: 17.70327518689925, cagr: 0.3049686739761972, lmdd: -0.905055487053021 }],
    ["KORU", "2015-01", "2025-12", 100, { first: "2015-01-02", last: "2025-12-31", n: 132, inv: 13200, value: 17376.139981472883, rate: 0.3163742410206729, irr: 0.04868144620328642, mdd: -0.8873722471166522, low: -0.8405697874023583, lval: 7433.339534883721, lrate: -0.4368682170542636, cagr: -0.05085223204063816, lmdd: -0.9614413177762525 }],
  ];
  const DD = {};
  const dec = (t) => (DD[t] = DD[t] || DC.decode(JSON.parse(fs.readFileSync(path.join(ROOT, "src", "assets", "data", `stock-${t.toLowerCase()}.json`), "utf8"))));
  const REAL = PY.map(([t, s, e, amt, w]) => {
    const r = DC.run(dec(t), { start: s, end: e, amt }), k = `${t} ${s}~${e}`;
    chk(`${k} 첫 매수일`, r.first, w.first); chk(`${k} 마지막 날`, r.last, w.last); chk(`${k} 매수 횟수`, r.n, w.n); chk(`${k} 투자금`, r.inv, w.inv);
    chk(`${k} 평가액`, r.value, w.value); chk(`${k} 수익률`, r.rate, w.rate); chk(`${k} 연환산`, r.irr, w.irr); chk(`${k} MDD`, r.mdd, w.mdd); chk(`${k} 최저`, r.low, w.low);
    chk(`${k} 거치식 평가액`, r.lump.value, w.lval); chk(`${k} 거치식 수익률`, r.lump.rate, w.lrate); chk(`${k} 거치식 CAGR`, r.lump.cagr, w.cagr); chk(`${k} 거치식 MDD`, r.lump.mdd, w.lmdd);
    return { t, s, e, amt, r };
  });
  const nf = (n, a, b) => Math.abs(n).toLocaleString("ko-KR", { minimumFractionDigits: a, maximumFractionDigits: b });
  const sg = (n) => (n < 0 ? "−" : n > 0 ? "+" : "");
  const usdM = (n) => `$${nf(n, 2, 2)}`, pc = (r) => `${sg(r)}${nf(r * 100, 2, 2)}%`;
  const ymK = (m) => `${m.slice(0, 4)}.${m.slice(5)}`;
  const EXR = [
    ["손계산 1", "1~3월 매달 $100, 첫 거래일 종가 $10 · $5 · $10, 마지막 날 $12", "10 + 20 + 10 = 40주 × $12", `<b>${usdM(h1.value)}</b> (${pc(h1.rate)}) · MDD ${pc(h1.mdd)} · 거치식 ${usdM(h1.lump.value)} (${pc(h1.lump.rate)})`],
    ["손계산 2", "2021.01.04 $10, 730일 뒤 $14.4에 $100씩", "(10 + 6.9444주) × $14.4, (1 + r)² = 1.44", `<b>${usdM(h2.value)}</b> (${pc(h2.rate)}) · 연환산 ${pc(h2.irr)} · 거치식 CAGR ${pc(h2.lump.cagr)}`],
    ...REAL.filter((x, i) => i < 3).map(({ t, s, e, amt, r }) => [`${t} 실제 가격`, `${ymK(s)} ~ ${ymK(e)} 매달 $${amt}`, `${r.n}번 · 투자금 ${usdM(r.inv)}`, `<b>${usdM(r.value)}</b> (${pc(r.rate)}) · 연환산 ${pc(r.irr)} · MDD ${pc(r.mdd)} · 거치식 ${usdM(r.lump.value)} (${pc(r.lump.rate)})`]),
  ];
  const DCA_WARN = "과거 가격으로 계산한 참고용이에요. 투자 권유가 아니에요. SOXL·TQQQ·KORU는 하루 수익률의 3배를 따라가는 레버리지 ETF라 위험이 매우 크고, 평가액이 고점에서 80~90% 넘게 줄었던 때도 있어요. 과거에 올랐다고 앞으로도 오른다는 뜻이 아니에요.";
  const META = { asOf: STOCK.map((x) => x.asOf).sort()[0], list: Object.fromEntries(STOCK.map((x) => [x.t, x.d0.slice(0, 7)])) };
  utilPage(utilById.dca, `<div class="dca" data-meta="${esc(JSON.stringify(META))}">
<form class="dd-form pay-form dca-form" autocomplete="off" novalidate>
  <fieldset class="seg dca-tk"><legend>종목</legend>${STOCK.map((x) => `<label><input type="radio" name="tk" value="${x.t}"><span>${x.t} <small>${STOCK_NAME[x.t]}</small></span></label>`).join("")}<label><input type="radio" name="tk" value="ALL"><span>3개 비교</span></label></fieldset>
  <div class="dca-period">
    <div class="dca-ym"><span class="dca-lab">시작</span><select name="sy" aria-label="시작 연도"></select><select name="sm" aria-label="시작 월"></select></div>
    <div class="dca-ym"><span class="dca-lab">끝</span><select name="ey" aria-label="끝 연도"></select><select name="em" aria-label="끝 월"></select></div>
  </div>
  <div class="dca-quick" role="group" aria-label="기간 빠르게 고르기"><button type="button" class="chip" data-range="1">최근 1년</button><button type="button" class="chip" data-range="3">3년</button><button type="button" class="chip" data-range="5">5년</button><button type="button" class="chip" data-range="10">10년</button><button type="button" class="chip" data-range="list">상장 이후</button></div>
  <fieldset class="seg dca-unit"><legend>매달 투자금 단위</legend><label><input type="radio" name="unit" value="krw" checked><span>원 (₩)</span></label><label><input type="radio" name="unit" value="usd"><span>달러 ($)</span></label></fieldset>
  <div class="row2 dca-money">
    <label><span>매달 투자금 <i data-u></i></span><input name="amt" type="text" inputmode="decimal" autocomplete="off"></label>
    <label data-krw><span>환율 <small class="hint">1달러 = 원, 고정</small></span><input name="fx" type="text" inputmode="decimal" autocomplete="off"></label>
  </div>
  <p class="hint dca-fxnote" data-krw>원으로 넣으면 이 환율 하나로 달러로 바꿔 사고, 결과도 같은 환율로 원으로 보여 줘요(환율 변동 미반영). 기본값 1,400원은 예시예요.</p>
  <label class="check"><input type="checkbox" name="lumpline"> 차트에 거치식(처음에 한 번에)도 그리기</label>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-reset>처음 값으로</button></div>
</form>
<div class="dd-result pay-result dca-result" aria-live="polite"></div>
<div class="dca-chart" hidden><div class="sq-chips dca-chips"></div><svg class="dca-svg" role="img" aria-label="적립식 자산 곡선" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-legend dca-legend" aria-hidden="true"></div></div>
<p class="hint sq-src">가격: ${esc(STOCK[0].src)} 일봉 종가(${esc(STOCK[0].basis)}) · 기준일 ${esc(META.asOf)} · 매수일 = 매달 첫 거래일 종가 · ${STOCK.map((x) => `${x.t} ${x.d0.slice(0, 4)}년 ${+x.d0.slice(5, 7)}월 상장`).join(", ")}. 수수료·세금·배당·환율 변동은 반영하지 않았어요.</p>
<p class="sq-warn" role="note">${esc(DCA_WARN)}</p>
</div>`, {
    scripts: ["dca-calc.js", "t-dca.js"], fileTool: false,
    after: `<h2 class="dd-h">계산 검증 (손계산·독립 계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex dca-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${r[0]}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">손계산 2건과, 실제 가격 구간 5건을 이 계산기와 따로 만든 계산(파이썬)으로 다시 계산한 값이 같은지 사이트를 만들 때마다 자동으로 확인해요(표에는 3건). 실제 가격 구간 표는 달러 기준이에요.</p>`
  });
}

// P2-54 RSI 매매 백테스트(SOXL·TQQQ·KORU): 계산식은 src/assets/rsi-bt-calc.js 한 벌(화면 t-rsibt.js와 아래 대조가 같은 파일을 vm으로 씀). 가격은 P2-50 데이터(STOCK)
// 흐름: 종목·일봉/주봉·기간·RSI 기간·매수/매도 기준·손절·수수료·초기 자금 → 매매 횟수·승률·누적 수익률·그냥 보유·MDD·평균 보유 → 가격 차트(매수▲·매도▼) + RSI 패널 → 자산 곡선(전략 vs 보유) → 거래 목록 → 한 줄 복사
// 빌드 때 ① 손계산 2건 ② 실제 데이터 6건을 파이썬 독립 계산(scripts/rsi-bt-verify.py) 값과 대조 ③ 미래 정보 미사용(뒤 가격을 잘라 내도 앞 결과가 같은지) 확인, 다르면 빌드를 멈춤
// 실제 데이터 구간은 모두 기준일보다 앞이라 데이터를 갱신해도 값이 그대로
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "rsi-bt-calc.js"), "utf8"), ctx);
  const RB = ctx.RSIBT;
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!(got === want || (typeof got === "number" && typeof want === "number" && near(got, want)))) throw new Error(`P2-54 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const mk = (cs) => ({ d: cs.map((_, i) => `2020-01-${String(i + 1).padStart(2, "0")}`), dn: cs.map((_, i) => 18262 + i), c: cs, o: cs, h: cs, l: cs });
  // 손계산 1: RSI(2), 종가 10·9·8·10·12·8·6·7(1월 1~8일), 매수 ≤ 30·매도 ≥ 70, $10,000
  // 3일: 변화 −1·−1 → 평균 상승 0·하락 1 → RSI 0 → $8 매수(1,250주). 4일: +2 → 상승 (0+2)/2 = 1, 하락 (1+0)/2 = 0.5 → RSI 66.67(보유)
  // 5일: +2 → 1.5·0.25 → RS 6 → RSI 85.71 → $12 매도 = $15,000(+50%, 2일). 6일: −4 → 0.75·2.125 → RSI 26.09 → $8 매수(1,875주)
  // 7일 $6(RSI 15.38), 8일 $7(RSI 40) → 미청산, 1,875 × $7 = $13,125(+31.25%). 최고 $15,000 → 7일 $11,250 → MDD −25%. 그냥 보유 1,000주 × $7 = $7,000(−30%), $12 → $6 MDD −50%
  const h1 = RB.run(mk([10, 9, 8, 10, 12, 8, 6, 7]), { start: "2020-01", end: "2020-01", n: 2 });
  chk("손계산1 거래 수", h1.trades.length, 2); chk("손계산1 첫 매수일", h1.trades[0].ed, "2020-01-03"); chk("손계산1 첫 매도일", h1.trades[0].xd, "2020-01-05"); chk("손계산1 첫 거래 수익률", h1.trades[0].ret, 0.5);
  chk("손계산1 미청산", h1.trades[1].why, "open"); chk("손계산1 둘째 매수 RSI", h1.trades[1].rin, 100 - 100 / (1 + 0.75 / 2.125));
  chk("손계산1 최종 자산", h1.value, 13125); chk("손계산1 누적 수익률", h1.rate, 0.3125); chk("손계산1 보유", h1.hvalue, 7000); chk("손계산1 MDD", h1.mdd, -0.25); chk("손계산1 보유 MDD", h1.hmdd, -0.5);
  chk("손계산1 승률", h1.winRate, 1); chk("손계산1 평균 보유", h1.avgDays, 2);
  // 손계산 2: 같은 가격에 손절 20% → 7일 $6 ≤ $8 × 0.8 = $6.4 → 손절 매도 $15,000 × 0.75 = $11,250(−25%). 8일 RSI 40이라 다시 안 삼 → +12.5%, 승률 1/2
  const h2 = RB.run(mk([10, 9, 8, 10, 12, 8, 6, 7]), { start: "2020-01", end: "2020-01", n: 2, stop: 0.2 });
  chk("손계산2 손절", h2.trades[1].why, "stop"); chk("손계산2 손절일", h2.trades[1].xd, "2020-01-07"); chk("손계산2 최종 자산", h2.value, 11250); chk("손계산2 수익률", h2.rate, 0.125); chk("손계산2 승률", h2.winRate, 0.5);
  // 실제 데이터: 파이썬 독립 계산 값(scripts/rsi-bt-verify.py 출력, 2026-11-10). 기본: 일봉, RSI(14), 30/70, 손절 없음, 수수료 0, $10,000
  const PY = [
    ["TQQQ", "2015-01", "2024-12", {}, { first: "2015-01-02", last: "2024-12-31", bars: 2516, trades: 11, closed: 11, wins: 10, stops: 0, value: 75879.36439401661, rate: 6.587936439401661, hvalue: 196498.6342190216, hrate: 18.64986342190216, mdd: -0.7494573643410853, hmdd: -0.8175454442813594, avgDays: 115.72727272727273, firstBuy: "2015-08-21", lastRet: 0.7398358821335322 }],
    ["SOXL", "2012-01", "2025-12", { weekly: true }, { first: "2012-01-06", last: "2025-12-31", bars: 731, trades: 3, closed: 3, wins: 3, stops: 0, value: 643884.4619405764, rate: 63.38844619405765, hvalue: 891032.4358702565, hrate: 88.10324358702564, mdd: -0.4608156638953117, hmdd: -0.8989943156974202, avgDays: 263.6666666666667, firstBuy: "2015-08-21", lastRet: 3.3791523482245127 }],
    ["KORU", "2016-01", "2025-06", { stop: 0.15, fee: 0.001 }, { first: "2016-01-04", last: "2025-06-30", bars: 2386, trades: 25, closed: 25, wins: 8, stops: 17, value: 15226.024229712444, rate: 0.5226024229712445, hvalue: 3894.847637415622, hrate: -0.6105152362584378, mdd: -0.7564991399723906, hmdd: -0.9614413177762525, avgDays: 59.6, firstBuy: "2016-01-15", lastRet: 0.6899017887368755 }],
    ["SOXL", "2018-01", "2025-12", { buy: 25, sell: 75, n: 10 }, { first: "2018-01-02", last: "2025-12-31", bars: 2011, trades: 6, closed: 6, wins: 6, stops: 0, value: 124838.11533202055, rate: 11.483811533202054, hvalue: 42235.687799583975, hrate: 3.2235687799583976, mdd: -0.6096811639740602, hmdd: -0.905055487053021, avgDays: 104.83333333333333, firstBuy: "2018-06-27", lastRet: 0.6301489921121826 }],
    ["TQQQ", "2011-01", "2025-12", { weekly: true, buy: 35, sell: 65, stop: 0.2 }, { first: "2011-01-07", last: "2025-12-31", bars: 783, trades: 7, closed: 7, wins: 4, stops: 3, value: 128771.83203319788, rate: 11.877183203319788, hvalue: 1271587.0718765075, hrate: 126.15870718765075, mdd: -0.6189169925479618, hmdd: -0.8046742689398216, avgDays: 131, firstBuy: "2011-08-19", lastRet: 1.50620588951083 }],
    ["SOXL", "2021-06", "2022-12", {}, { first: "2021-06-01", last: "2022-12-30", bars: 401, trades: 1, closed: 0, wins: 0, stops: 0, value: 2659.515951595159, rate: -0.7340484048404841, hvalue: 2522.170057381325, hrate: -0.7477829942618675, mdd: -0.864170913367307, hmdd: -0.905055487053021, avgDays: null, firstBuy: "2022-01-27", lastRet: -0.7340484048404841 }],
  ];
  const DD = {};
  const dec = (t) => (DD[t] = DD[t] || RB.decode(JSON.parse(fs.readFileSync(path.join(ROOT, "src", "assets", "data", `stock-${t.toLowerCase()}.json`), "utf8"))));
  const REAL = PY.map(([t, s, e, o, w]) => {
    const r = RB.run(dec(t), { start: s, end: e, ...o }), k = `${t} ${s}~${e}${o.weekly ? " 주봉" : ""}`;
    if (r.err) throw new Error(`P2-54 ${k} 계산 실패`);
    chk(`${k} 첫 봉`, r.first, w.first); chk(`${k} 마지막 봉`, r.last, w.last); chk(`${k} 봉 수`, r.bars, w.bars); chk(`${k} 거래 수`, r.trades.length, w.trades); chk(`${k} 청산`, r.closed, w.closed);
    chk(`${k} 수익 거래`, r.wins, w.wins); chk(`${k} 손절`, r.trades.filter((x) => x.why === "stop").length, w.stops); chk(`${k} 최종 자산`, r.value, w.value); chk(`${k} 누적 수익률`, r.rate, w.rate);
    chk(`${k} 보유 자산`, r.hvalue, w.hvalue); chk(`${k} 보유 수익률`, r.hrate, w.hrate); chk(`${k} MDD`, r.mdd, w.mdd); chk(`${k} 보유 MDD`, r.hmdd, w.hmdd); chk(`${k} 평균 보유`, r.avgDays, w.avgDays);
    chk(`${k} 첫 매수일`, r.trades.length ? r.trades[0].ed : null, w.firstBuy); chk(`${k} 마지막 거래 수익률`, r.trades.length ? r.trades[r.trades.length - 1].ret : null, w.lastRet);
    return { t, s, e, o, r };
  });
  // 미래 정보 미사용: 가격 데이터를 중간 날짜에서 잘라 낸 뒤 같은 설정으로 다시 계산 → 자른 날 앞의 RSI·자산·보유 여부·매매가 모두 같아야 함(자른 주의 주봉은 덜 찬 주라 제외)
  const cut = (D, i) => Object.fromEntries(Object.entries(D).map(([k, v]) => [k, v.slice(0, i)]));
  for (const [t, s, e, o, at] of [["TQQQ", "2015-01", "2024-12", {}, "2020-03-16"], ["SOXL", "2012-01", "2025-12", { weekly: true }, "2022-10-12"], ["KORU", "2016-01", "2025-06", { stop: 0.15, fee: 0.001 }, "2020-03-19"]]) {
    const D = dec(t), ci = D.d.findIndex((d) => d >= at), full = RB.run(D, { start: s, end: e, ...o }), part = RB.run(cut(D, ci + 1), { start: s, end: e, ...o });
    const m = part.series.B.length - (o.weekly ? 1 : 0), k = `${t} ${at}에서 자름`;
    if (!(m > 100)) throw new Error(`P2-54 ${k}: 비교할 봉이 적음`);
    for (let j = 0; j < m; j++) {
      if (full.series.B[j].e !== part.series.B[j].e || full.series.rsi[j] !== part.series.rsi[j] || full.series.eq[j] !== part.series.eq[j] || full.series.pos[j] !== part.series.pos[j]) throw new Error(`P2-54 미래 정보 사용 의심: ${k}, ${j}번째 봉(${D.d[part.series.B[j].e]})이 뒤 가격에 따라 달라짐`);
    }
    const ft = full.trades.filter((x) => x.ek < m), pt = part.trades.filter((x) => x.ek < m);
    if (ft.length !== pt.length || ft.some((x, j) => x.ed !== pt[j].ed || x.pin !== pt[j].pin || (x.xk != null && x.xk < m && x.xd !== pt[j].xd))) throw new Error(`P2-54 미래 정보 사용 의심: ${k}, 거래 목록이 다름`);
  }
  const nf = (n, a, b) => Math.abs(n).toLocaleString("ko-KR", { minimumFractionDigits: a, maximumFractionDigits: b });
  const sg = (n) => (n < 0 ? "−" : n > 0 ? "+" : "");
  const usdM = (n) => `$${nf(n, 0, 0)}`, pc = (r) => `${sg(r)}${nf(r * 100, 1, 1)}%`;
  const ymK = (m) => `${m.slice(0, 4)}.${m.slice(5)}`;
  const optK = (o) => [o.weekly ? "주봉" : "일봉", `RSI(${o.n || 14}) ≤ ${o.buy ?? 30} 매수 · ≥ ${o.sell ?? 70} 매도`, o.stop ? `손절 ${o.stop * 100}%` : "", o.fee ? `수수료 ${o.fee * 100}%` : ""].filter(Boolean).join(" · ");
  const EXR = [
    ["손계산 1", "RSI(2), 종가 $10·9·8·10·12·8·6·7, 30/70, $10,000", "RSI 0에 $8 매수 → RSI 85.7에 $12 매도(+50%) → RSI 26.1에 $8 매수 → 미청산 $7", `<b>${usdM(h1.value)}</b> (${pc(h1.rate)}) · MDD ${pc(h1.mdd)} · 보유 ${usdM(h1.hvalue)} (${pc(h1.hrate)})`],
    ["손계산 2", "손계산 1 + 손절 20%", "$6 ≤ $8 × 0.8 → 손절(−25%)", `<b>${usdM(h2.value)}</b> (${pc(h2.rate)}) · 승률 ${nf(h2.winRate * 100, 0, 0)}%`],
    ...REAL.filter((x, i) => [0, 1, 2, 5].includes(i)).map(({ t, s, e, o, r }) => [`${t} 실제 가격`, `${ymK(s)} ~ ${ymK(e)} · ${optK(o)}`, `매매 ${r.trades.length}번${r.open ? "(미청산 1)" : ""} · 승률 ${r.winRate == null ? "–" : nf(r.winRate * 100, 0, 0) + "%"}`, `<b>${pc(r.rate)}</b> · MDD ${pc(r.mdd)} · 그냥 보유 ${pc(r.hrate)} (MDD ${pc(r.hmdd)})`]),
  ];
  const RSB_WARN = "과거 가격으로 계산한 참고용이에요. 투자 권유가 아니에요. 과거에 잘 맞은 RSI 기준이 앞으로도 맞는다는 보장은 없어요. SOXL·TQQQ·KORU는 하루 수익률의 3배를 따라가는 레버리지 ETF라 위험이 매우 크고, 과매도(RSI 30 이하)에서 사도 더 떨어져 70~90% 넘게 잃은 때가 있어요.";
  const META = { asOf: STOCK.map((x) => x.asOf).sort()[0], list: Object.fromEntries(STOCK.map((x) => [x.t, x.d0.slice(0, 7)])) };
  utilPage(utilById.rsibt, `<div class="rsb dca" data-meta="${esc(JSON.stringify(META))}">
<form class="dd-form pay-form dca-form rsb-form" autocomplete="off" novalidate>
  <fieldset class="seg dca-tk"><legend>종목</legend>${STOCK.map((x) => `<label><input type="radio" name="tk" value="${x.t}"><span>${x.t} <small>${STOCK_NAME[x.t]}</small></span></label>`).join("")}</fieldset>
  <fieldset class="seg rsb-tf"><legend>봉</legend><label><input type="radio" name="tf" value="d" checked><span>일봉 <small>하루 1개</small></span></label><label><input type="radio" name="tf" value="w"><span>주봉 <small>한 주 1개</small></span></label></fieldset>
  <div class="dca-period">
    <div class="dca-ym"><span class="dca-lab">시작</span><select name="sy" aria-label="시작 연도"></select><select name="sm" aria-label="시작 월"></select></div>
    <div class="dca-ym"><span class="dca-lab">끝</span><select name="ey" aria-label="끝 연도"></select><select name="em" aria-label="끝 월"></select></div>
  </div>
  <div class="dca-quick" role="group" aria-label="기간 빠르게 고르기"><button type="button" class="chip" data-range="1">최근 1년</button><button type="button" class="chip" data-range="3">3년</button><button type="button" class="chip" data-range="5">5년</button><button type="button" class="chip" data-range="10">10년</button><button type="button" class="chip" data-range="list">상장 이후</button></div>
  <div class="rsb-rule">
    <label><span>RSI 기간</span><input name="n" type="text" inputmode="numeric" autocomplete="off"></label>
    <label><span>매수 RSI ≤</span><input name="buy" type="text" inputmode="decimal" autocomplete="off"></label>
    <label><span>매도 RSI ≥</span><input name="sell" type="text" inputmode="decimal" autocomplete="off"></label>
  </div>
  <div class="dca-quick rsb-preset" role="group" aria-label="매수·매도 기준 빠르게 고르기"><button type="button" class="chip" data-rule="30,70">30 / 70 (기본)</button><button type="button" class="chip" data-rule="25,75">25 / 75</button><button type="button" class="chip" data-rule="20,80">20 / 80</button><button type="button" class="chip" data-rule="40,60">40 / 60</button></div>
  <div class="rsb-rule rsb-opt">
    <label><span>손절 % <small class="hint">비우면 끔</small></span><input name="stop" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 15"></label>
    <label><span>수수료 % <small class="hint">거래마다</small></span><input name="fee" type="text" inputmode="decimal" autocomplete="off"></label>
    <label><span>초기 자금 ($)</span><input name="cap" type="text" inputmode="decimal" autocomplete="off"></label>
  </div>
  <p class="hint rsb-assume">가정: 신호는 그 봉 <b>종가로 계산한 RSI</b>, 체결도 <b>그 봉 종가</b>예요. 전액 매수·전량 매도, 보유 중 매수 신호는 무시해요. 손절은 종가가 매수가보다 그 % 이상 떨어진 봉의 종가에 팔아요.</p>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-reset>처음 값으로</button></div>
</form>
<div class="dd-result pay-result dca-result rsb-result" aria-live="polite"></div>
<div class="dca-chart rsb-pchart" hidden><div class="sq-chips rsb-pchips"></div><svg class="rsb-psvg" role="img" aria-label="가격 차트와 매수·매도 표시" xmlns="http://www.w3.org/2000/svg"></svg><svg class="sq-rsi rsb-rsvg" role="img" aria-label="RSI" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-legend rsb-plegend" aria-hidden="true"></div></div>
<div class="dca-chart rsb-echart" hidden><div class="sq-chips dca-chips rsb-echips"></div><svg class="dca-svg rsb-esvg" role="img" aria-label="자산 곡선" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-legend dca-legend rsb-elegend" aria-hidden="true"></div></div>
<p class="hint sq-src">가격: ${esc(STOCK[0].src)} 일봉(${esc(STOCK[0].basis)}) · 기준일 ${esc(META.asOf)} · 주봉 = 월~금 한 주를 묶은 봉(종가 = 그 주 마지막 거래일 종가) · ${STOCK.map((x) => `${x.t} ${x.d0.slice(0, 4)}년 ${+x.d0.slice(5, 7)}월 상장`).join(", ")}. RSI는 상장일부터의 가격으로 계산해요. 세금·배당·환율은 반영하지 않았어요.</p>
<p class="sq-warn" role="note">${esc(RSB_WARN)}</p>
</div>`, {
    scripts: ["rsi-bt-calc.js", "t-rsibt.js"], fileTool: false,
    after: `<h2 class="dd-h">계산 검증 (손계산·독립 계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex dca-ex rsb-ex"><thead><tr><th scope="col">경우</th><th scope="col">설정</th><th scope="col">매매</th><th scope="col">누적 수익률</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${r[0]}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">손계산 2건과, 실제 가격 구간 6건을 이 계산기와 따로 만든 계산(파이썬)으로 다시 계산한 값이 같은지, 그리고 뒤 가격을 잘라 내도 앞 결과가 똑같은지(미래 가격을 쓰지 않는지) 사이트를 만들 때마다 자동으로 확인해요(표에는 실제 구간 4건). 초기 자금 $10,000 기준이에요.</p>`
  });
}

// P2-53 해외주식 양도소득세 계산기: 요율은 content/tax-overseas-2026.mjs(OST) 한 곳, 계산식은 src/assets/ostax-calc.js 한 벌(화면 t-ostax.js와 아래 대조가 같은 파일을 vm으로 씀)
// 흐름: 과세 연도 → 종목 줄(원 또는 달러 + 매수·매도 결제일 환율) → 수수료(선택) → 통산 → 기본공제 → 과세표준 × 20% → 지방소득세 10% → 한 줄 복사 → 다음 툴
// 빌드 때 ① 국세청 안내서 사례 2건 ② 증권사(삼성증권) 안내 사례 3건 ③ 손계산 2건과 대조하고, 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "ostax-calc.js"), "utf8"), ctx);
  const OC = ctx.OSTAX;
  const Y = OST.defaultYear;
  if (!OST.years[Y]) throw new Error(`P2-53 요율 파일에 ${Y}년 값이 없음`);
  const chk = (name, got, want) => { if (Math.abs(got - want) > 1e-6) throw new Error(`P2-53 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const K = (buy, sell, name = "") => ({ name, cur: "krw", buy, sell });
  const D = (buy, sell, bfx, sfx, name = "") => ({ name, cur: "usd", buy, sell, bfx, sfx });
  const run = (rows, o = {}) => OC.calc(OST, { year: Y, rows, ...o });
  // 국세청 「2025년 해외주식과 세금」 p.13 사례 2: 국외주식(일반법인) 양도소득금액 1억원, 기본공제는 국내 주식 예정신고에서 이미 받음 → 과세표준 1억원 × 20% = 2,000만원
  const n1 = run([K(100000000, 200000000)], { dedUsed: true });
  chk("국세청 사례2 과세표준", n1.base, 100000000); chk("국세청 사례2 산출세액", n1.tax, 20000000); chk("국세청 사례2 기본공제", n1.ded, 0);
  // 국세청 같은 쪽 사례 1: 국내 주식 1억1천만원 + 국외 주식 −6,700만원 통산 = 4,300만원 − 기본공제 250만원 = 과세표준 4,050만원(사례 세율은 국내 중소기업 주식 10%라 세율은 대조하지 않음)
  const n2 = run([K(200000000, 310000000, "국내"), K(100000000, 33000000, "국외")]);
  chk("국세청 사례1 통산", n2.net, 43000000); chk("국세청 사례1 기본공제", n2.ded, 2500000); chk("국세청 사례1 과세표준", n2.base, 40500000);
  // 삼성증권 안내 사례 1: 양도가액 7,000만원 − 취득가액 6,000만원 − 수수료 등 100만원 = 900만원 − 250만원 = 650만원 × 20% = 130만원, 지방소득세 13만원
  const s1 = run([K(60000000, 70000000)], { fee: { mode: "krw", krw: 1000000 } });
  chk("증권사 사례1 양도차익", s1.net, 9000000); chk("증권사 사례1 과세표준", s1.base, 6500000); chk("증권사 사례1 세액", s1.tax, 1300000); chk("증권사 사례1 지방소득세", s1.local, 130000);
  // 삼성증권 사례 2·3: 주가 100 → 120 × 1,000주, 환율 170 → 187(상승)이면 양도차익 544만원, 170 → 153(하락)이면 136만원
  const s2 = run([D(100000, 120000, 170, 187)]), s3 = run([D(100000, 120000, 170, 153)]);
  chk("증권사 사례2 환율 상승", s2.net, 5440000); chk("증권사 사례3 환율 하락", s3.net, 1360000); chk("증권사 사례3 세금", s3.total, 0);
  // 손계산 1(화면 「예시 넣기」와 같음): 엔비디아 $10,000×1,350 → $14,000×1,420 = +6,380,000 / 테슬라 $8,000×1,300 → $6,500×1,400 = −1,300,000 / 애플(원) 300만 → 390만 = +900,000
  // 통산 5,980,000 − 2,500,000 = 3,480,000 × 20% = 696,000, 지방 69,600, 합계 765,600
  const h1 = run([D(10000, 14000, 1350, 1420, "엔비디아"), D(8000, 6500, 1300, 1400, "테슬라"), K(3000000, 3900000, "애플")]);
  chk("손계산1 이익 합", h1.gains, 7280000); chk("손계산1 손실 합", h1.losses, -1300000); chk("손계산1 통산", h1.net, 5980000);
  chk("손계산1 과세표준", h1.base, 3480000); chk("손계산1 양도세", h1.tax, 696000); chk("손계산1 지방세", h1.local, 69600); chk("손계산1 합계", h1.total, 765600);
  // 손계산 2(수수료율·원 미만 버림): $20,000×1,300 = 26,000,000 → $25,000×1,450 = 36,250,000, 수수료 0.25% × 62,250,000 = 155,625
  // 손익 10,094,375 − 2,500,000 = 7,594,375 × 20% = 1,518,875, 지방 151,887.5 → 151,887, 합계 1,670,762
  const h2 = run([D(20000, 25000, 1300, 1450)], { fee: { mode: "rate", rate: 0.0025 } });
  chk("손계산2 수수료", h2.fees, 155625); chk("손계산2 통산", h2.net, 10094375); chk("손계산2 과세표준", h2.base, 7594375); chk("손계산2 양도세", h2.tax, 1518875); chk("손계산2 지방세", h2.local, 151887); chk("손계산2 합계", h2.total, 1670762);
  // 신고 기한: 2025년 양도 → 2026.5.31.이 일요일이라 6.1.까지, 2026년 양도 → 2027.5.1.~5.31.
  const d25 = OC.deadline(OST, 2025), d26 = OC.deadline(OST, 2026);
  if (d25.to !== "2026-06-01" || d26.from !== "2027-05-01" || d26.to !== "2027-05-31") throw new Error(`P2-53 신고 기한 불일치: ${d25.to} / ${d26.from}~${d26.to}`);
  const wn = (n) => `${n < 0 ? "−" : ""}${Math.abs(Math.round(n)).toLocaleString("ko-KR")}원`;
  const EXR = [
    ["국세청 사례 (국외주식, 공제 이미 사용)", "국외주식 양도소득금액 100,000,000원, 기본공제는 국내 주식 예정신고에서 받음", "100,000,000 × 20%", `과세표준 ${wn(n1.base)} · 양도세 <b>${wn(n1.tax)}</b> (안내서 20,000천원과 같음)`],
    ["국세청 사례 (국내·국외 통산)", "국내 주식 +110,000,000원, 국외 주식 −67,000,000원", "110,000,000 − 67,000,000 − 2,500,000", `통산 ${wn(n2.net)} · 과세표준 <b>${wn(n2.base)}</b> (안내서 40,500천원과 같음, 사례 세율 10%는 대조 제외)`],
    ["증권사 사례 (수수료)", "양도가액 70,000,000원, 취득가액 60,000,000원, 수수료 등 1,000,000원", "(9,000,000 − 2,500,000) × 20%", `과세표준 ${wn(s1.base)} · 양도세 <b>${wn(s1.tax)}</b> · 지방세 ${wn(s1.local)} (안내 130만·13만원과 같음)`],
    ["증권사 사례 (환율)", "외화 100 → 120 × 1,000주, 환율 170 → 187 / 170 → 153", "120,000 × 187 − 100,000 × 170", `환율 상승 양도차익 <b>${wn(s2.net)}</b> · 하락 ${wn(s3.net)} (안내 544만·136만원과 같음)`],
    ["손계산 1 (예시 넣기)", "엔비디아 $10,000(1,350원) → $14,000(1,420원), 테슬라 $8,000(1,300원) → $6,500(1,400원), 애플 3,000,000원 → 3,900,000원", "6,380,000 − 1,300,000 + 900,000 − 2,500,000", `과세표준 ${wn(h1.base)} · 양도세 ${wn(h1.tax)} + 지방세 ${wn(h1.local)} = <b>${wn(h1.total)}</b>`],
    ["손계산 2 (수수료율 0.25%)", "$20,000(1,300원) → $25,000(1,450원), 수수료율 0.25%", "10,250,000 − 155,625 − 2,500,000", `과세표준 ${wn(h2.base)} · 양도세 ${wn(h2.tax)} + 지방세 ${wn(h2.local)} = <b>${wn(h2.total)}</b>`],
  ];
  const OST_WARN = "참고용 추정치예요. 실제 신고는 홈택스(국세청)나 세무사에게 확인하세요. 투자 권유나 매도 추천이 아니에요. 국내시장 복귀계좌(RIA) 공제, 외국납부세액공제, 중소기업 주식 10% 세율 같은 특례는 넣지 않았어요.";
  const y0 = OST.years[Y];
  const due = OC.deadline(OST, Y);
  const rates = `<script type="application/json" id="ostax-rates">${JSON.stringify(OST).replace(/</g, "\\u003c")}</script>`;
  utilPage(utilById.ostax, `<div class="ost">
<form class="dd-form pay-form avg-form ost-form" autocomplete="off" novalidate>
  <label class="ost-year"><span>과세 연도 (판 해)</span><select name="year"></select></label>
  <p class="ost-sub"><b>판 종목</b> <small class="hint">그해 판 종목을 줄마다 넣으세요. 손실 난 종목도 함께 넣어야 통산돼요.</small></p>
  <ol class="ost-rows"></ol>
  <button type="button" class="btn ghost avg-add" data-add>+ 종목 줄 추가</button>
  <p class="hint ost-fxnote">달러 종목은 <b>매수·매도 결제일의 기준환율</b>을 넣어요. 증권사 「해외주식 양도소득세 계산 자료」의 원화 금액이 있으면 통화를 원으로 바꿔 그 금액을 넣는 게 가장 정확해요.</p>
  <fieldset class="seg ost-fee"><legend>수수료 (필요경비, 선택)</legend><label><input type="radio" name="feemode" value="none" checked><span>안 넣음</span></label><label><input type="radio" name="feemode" value="rate"><span>수수료율 %</span></label><label><input type="radio" name="feemode" value="krw"><span>합계 금액(원)</span></label></fieldset>
  <label data-fee="rate" hidden><span>매매 수수료율 (%) <small class="hint">매수·매도 금액에 각각 적용</small></span><input name="feerate" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 0.25"></label>
  <label data-fee="krw" hidden><span>그해 수수료 등 합계 (원)</span><input name="feekrw" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 150,000"></label>
  <label class="check"><input type="checkbox" name="dedused"> 기본공제 250만 원을 이미 받았어요 (같은 해 국내 대주주·비상장 주식 양도 신고 등)</label>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-reset>모두 지우기</button></div>
</form>
<div class="dd-result pay-result avg-result ost-result" aria-live="polite"></div>
<p class="sq-warn" role="note">${esc(OST_WARN)}</p>
</div>${rates}`, {
    scripts: ["ostax-calc.js", "t-ostax.js"], fileTool: false,
    after: `<h2 class="dd-h">계산 검증 (국세청·증권사 안내 사례, 손계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex ost-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">세금 = (통산 손익 − 기본공제 ${(y0.deduction / 1e4).toLocaleString("ko-KR")}만 원) × ${Math.round(y0.rate * 100)}% + 그 세액의 ${Math.round(y0.localRatio * 100)}%(지방소득세). 위 사례는 사이트를 만들 때마다 이 계산기로 다시 계산해 같은지 자동으로 확인해요. 과세표준과 세액은 원 미만을 버렸어요(가정). ${Y}년에 판 주식은 ${due.from.slice(0, 4)}년 5월 ${+due.from.slice(8)}일 ~ ${+due.to.slice(5, 7)}월 ${+due.to.slice(8)}일에 신고·납부해요.</p>
<section class="prose pay-src" aria-labelledby="ost-src-h"><h2 id="ost-src-h">기준·출처 (확인일 ${esc(OST.checked)})</h2>
<ul>${OST.sources.map((x) => `<li><b>${esc(x.name)}</b> — <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.by)}<span class="sr"> (새 창, 외부 사이트)</span></a> · ${esc(x.date)}${x.check === "2차" ? " · <small>법령 원문 대신 증권사·언론 안내로 확인</small>" : ""}</li>`).join("")}</ul>
<p class="hint">이 계산기에 넣지 않은 것: ${OST.notIncluded.map((x) => esc(x)).join(" / ")}.</p>
<p class="hint">세법은 해마다 바뀔 수 있어요. 이 계산기는 ${Object.keys(OST.years).join("·")}년 양도분 기준으로 계산하는 <b>참고용 추정치</b>이고, 실제 신고 금액은 국세청 홈택스(국번 없이 126)나 세무사에게 확인하세요.</p></section>`
  });
}

// P2-55 복리 계산기 · 배당 계산기: 계산식·세율은 src/assets/compound-calc.js 한 벌(화면 t-cmp.js와 아래 대조가 같은 파일을 vm으로 씀)
// 흐름: 탭(복리 | 배당) → 원금·적립금·수익률·기간·주기·적립 시점(·물가) → 최종 자산·납입·수익·72의 법칙 → 원금 vs 자산 그래프 → 연도별 표 → 한 줄 복사
//       배당: 투자금 → 연·월 배당(세전·세후) / 목표 월 배당 → 필요 투자금, (선택) 배당 재투자 n년 뒤 월 배당
// 빌드 때 ① 손계산 ② 엑셀 FV 공식(닫힌 식, 아래 fvX) ③ 파이썬 독립 계산(scripts/compound-verify.py, Decimal 40자리)과 대조하고, 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "compound-calc.js"), "utf8"), ctx);
  const CC = ctx.CMPCALC, RU = CC.RULES;
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!(got === want || (typeof got === "number" && typeof want === "number" && near(got, want)))) throw new Error(`P2-55 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const cp = (o) => { const r = CC.compound(o); if (r.err) throw new Error(`P2-55 계산 실패 ${JSON.stringify(o)}`); return r; };
  // 엑셀 =FV(i, n, −pmt, −pv, type) 닫힌 식. 계산기는 달마다 굴리는 방식이라 서로 다른 방법으로 같은 값이 나와야 함
  const fvX = (i, n, pmt, pv, type = 0) => (i === 0 ? pv + pmt * n : pv * (1 + i) ** n + (pmt * ((1 + i) ** n - 1) / i) * (1 + i * type));
  // 연복리(그해 적립금은 연말까지 단리) = 1년치 적립 효과 C = pmt × (12 + r × (월초 78 | 월말 66) ÷ 12)를 연 단위 FV에 넣은 것
  const fvY = (p0, pmt, r, y, begin) => fvX(r, y, pmt * (12 + (r * (begin ? 78 : 66)) / 12), p0);
  if (RU.kr !== 0.154 || RU.us !== 0.15 || RU.gross !== 20000000) throw new Error("P2-55 세율·기준 값이 출처 확인 값과 다름(RULES)");
  // 손계산 1: 매달 10만 원, 연 12% 연복리, 1년. 월말 적립이면 적립금마다 이자 11·10·…·0개월 → 100,000 × 12% × 66 ÷ 12 = 66,000 → 1,266,000원. 월초면 12·…·1개월(78) → 1,278,000원
  //          2년(월말): 1,266,000 × 1.12 + 1,266,000 = 2,683,920원
  const h1e = cp({ pmt: 100000, rate: 0.12, years: 1, freq: "y" }), h1b = cp({ pmt: 100000, rate: 0.12, years: 1, freq: "y", timing: "begin" }), h1y = cp({ pmt: 100000, rate: 0.12, years: 2, freq: "y" });
  chk("손계산1 월말", h1e.fv, 1266000); chk("손계산1 월초", h1b.fv, 1278000); chk("손계산1 2년", h1y.fv, 2683920); chk("손계산1 2년 납입", h1y.paid, 2400000); chk("손계산1 2년차 수익", h1y.rows[1].gain, 2683920 - 1266000 - 1200000);
  // 손계산 2: 1,000만 원 연 7% 연복리 10년 거치 = 10,000,000 × 1.07¹⁰ = 19,671,513.57원. 72의 법칙 6% → 12년, 정확히 ln2 ÷ ln1.06 = 11.90년
  const h2 = cp({ p0: 10000000, rate: 0.07, years: 10, freq: "y" }), h72 = cp({ p0: 1, rate: 0.06, years: 1, freq: "y" });
  chk("손계산2 거치", h2.fv, 19671513.572895654); chk("손계산2 72의 법칙", h72.r72, 12); chk("손계산2 정확한 두 배", h72.dbl, 11.895661045941875);
  // 손계산 3: 수익률 0% → 원금 + 적립금 × 개월 수, 이자 0
  const h3 = cp({ p0: 1000000, pmt: 100000, rate: 0, years: 3 });
  chk("손계산3 0%", h3.fv, 4600000); chk("손계산3 0% 이자", h3.interest, 0);
  // 배당 손계산: 1억 × 5% = 연 500만(세전) − 15.4% 77만 = 423만(세후), 월 352,500원. 월 세후 100만 ÷ 0.846 × 12 ÷ 5% = 283,687,943원. 미국 15%: 1억 × 4% × 0.85 ÷ 12 = 283,333원
  const d1 = CC.dividend({ amt: 100000000, yld: 0.05, tax: RU.kr }), d2 = CC.need({ target: 1000000, basis: "post", yld: 0.05, tax: RU.kr }), d3 = CC.need({ target: 1000000, basis: "pre", yld: 0.04, tax: RU.kr }), d4 = CC.dividend({ amt: 100000000, yld: 0.04, tax: RU.us });
  chk("배당 세전 연", d1.yPre, 5000000); chk("배당 세금 연", d1.yTax, 770000); chk("배당 세후 연", d1.yPost, 4230000); chk("배당 세후 월", d1.mPost, 352500);
  chk("역계산 세후 100만", d2.amt, 283687943.26241136); chk("역계산 세후 확인", d2.mPost, 1000000); chk("역계산 세전 100만 4%", d3.amt, 300000000); chk("미국 15% 월", d4.mPost, 283333.3333333333);
  if (d1.gross || !CC.dividend({ amt: 400000001, yld: 0.05, tax: RU.kr }).gross) throw new Error("P2-55 금융소득 2천만 원 초과 판정 불일치");
  // 파이썬 독립 계산(scripts/compound-verify.py 출력, 2026-11-10) — 엑셀 FV와 같은 닫힌 식을 Decimal로
  const PY = [
    ["월복리 월말", { p0: 10000000, pmt: 500000, rate: 0.06, years: 10 }, 100133640.74355446, () => fvX(0.005, 120, 500000, 10000000)],
    ["월복리 월초", { p0: 10000000, pmt: 500000, rate: 0.06, years: 10, timing: "begin" }, 100543339.11057061, () => fvX(0.005, 120, 500000, 10000000, 1)],
    ["연복리 월초 30년", { p0: 5000000, pmt: 300000, rate: 0.08, years: 30, freq: "y", timing: "begin" }, 475805025.3873647, () => fvY(5000000, 300000, 0.08, 30, true)],
    ["처음 값(7% 20년)", { p0: 10000000, pmt: 500000, rate: 0.07, years: 20 }, 300850718.40257853, () => fvX(0.07 / 12, 240, 500000, 10000000)],
  ];
  const PYR = PY.map(([k, o, py, xl]) => { const r = cp(o); chk(`${k} 파이썬`, r.fv, py); chk(`${k} 엑셀 FV`, r.fv, xl()); return { k, o, r }; });
  const re1 = CC.reinvest({ amt: 100000000, yld: 0.04, tax: RU.kr, years: 10 }), re2 = CC.reinvest({ amt: 50000000, yld: 0.05, tax: RU.kr, years: 15, pmt: 1000000 });
  chk("재투자1 파이썬", re1.fv, 140203359.58630905); chk("재투자1 월 배당", re1.after.mPost, (140203359.58630905 * 0.04 * 0.846) / 12); chk("재투자2 파이썬", re2.fv, 344972056.399092);
  const ex = cp({ p0: 10000000, pmt: 500000, rate: 0.06, years: 10, infl: 0.025 }), dflt = PYR[3].r, rl = cp({ p0: 10000000, pmt: 500000, rate: 0.07, years: 20, infl: 0.025 });
  chk("실질 가치(파이썬)", rl.real, 183600451.5792979); chk("실효 연 수익률 7% 월복리", rl.eff, 0.0722900808562359);
  // 엑셀 FV와 격자 대조: 원금 3 × 적립 3 × 수익률 5 × 기간 4 × 주기 2 × 시점 2(원금·적립 모두 0인 경우 제외), 연도별 표 마지막 줄·그래프 끝값도 같은지
  let grid = 0;
  for (const p0 of [0, 1000000, 37000000]) for (const pmt of [0, 250000, 1234567]) for (const rate of [0, 0.01, 0.055, 0.12, 0.3]) for (const years of [1, 7, 25, 60]) for (const freq of ["m", "y"]) for (const timing of ["end", "begin"]) {
    if (!(p0 + pmt > 0)) continue;
    const r = cp({ p0, pmt, rate, years, freq, timing }), b = timing === "begin";
    const want = freq === "m" ? fvX(rate / 12, years * 12, pmt, p0, b ? 1 : 0) : fvY(p0, pmt, rate, years, b);
    chk(`격자 ${p0}/${pmt}/${rate}/${years}/${freq}/${timing}`, r.fv, want); chk("격자 표", r.rows[years - 1].value, r.fv); chk("격자 그래프", r.series.bal[years * 12], r.fv); chk("격자 납입", r.paid, p0 + pmt * years * 12);
    grid++;
  }
  const wn = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
  const EXR = [
    ["손계산 · 연복리 적립", "매달 100,000원, 연 12% 연복리, 1년 (월말 / 월초), 2년", "100,000 × 12 + 100,000 × 12% × 66 ÷ 12", `월말 <b>${wn(h1e.fv)}</b> · 월초 ${wn(h1b.fv)} · 2년 ${wn(h1y.fv)}`],
    ["손계산 · 연복리 거치", "10,000,000원, 연 7%, 10년", "10,000,000 × 1.07¹⁰", `<b>${wn(h2.fv)}</b> · 72의 법칙 6% → ${h72.r72}년 (정확히 ${h72.dbl.toFixed(2)}년)`],
    ["엑셀 FV · 월복리 월말", "처음 10,000,000원 + 매달 500,000원, 연 6%, 10년", "=FV(6%/12, 120, −500000, −10000000, 0)", `<b>${wn(PYR[0].r.fv)}</b> · 넣은 돈 ${wn(PYR[0].r.paid)}`],
    ["엑셀 FV · 월복리 월초", "같은 조건, 월초 적립", "=FV(6%/12, 120, −500000, −10000000, 1)", `<b>${wn(PYR[1].r.fv)}</b> · 월말 적립에 물가 2.5%면 실질 ${wn(ex.real)}`],
    ["처음 값", "처음 10,000,000원 + 매달 500,000원, 연 7% 월복리, 20년", "=FV(7%/12, 240, −500000, −10000000, 0)", `<b>${wn(dflt.fv)}</b> · 수익 ${wn(dflt.interest)}`],
    ["배당 · 투자금 → 월 배당", "100,000,000원, 배당률 5%, 배당세 15.4%", "5,000,000 × (1 − 0.154) ÷ 12", `연 세후 ${wn(d1.yPost)} · 월 세후 <b>${wn(d1.mPost)}</b>`],
    ["배당 · 월 100만 원 역계산", "월 세후 1,000,000원, 배당률 5%, 15.4%", "1,000,000 ÷ 0.846 × 12 ÷ 5%", `필요 투자금 <b>${wn(d2.amt)}</b>`],
    ["배당 재투자", "100,000,000원, 배당률 4%, 15.4%, 10년 월복리 재투자", "=FV(4% × 0.846 / 12, 120, 0, −100000000)", `자산 <b>${wn(re1.fv)}</b> · 월 배당(세후) ${wn(re1.after.mPost)}`],
  ];
  const CMP_WARN = "계산 결과는 참고용이에요. 투자 권유가 아니에요. 실제 수익률은 해마다 오르내리고 원금 손실이 날 수 있어요. 배당은 회사·ETF 사정에 따라 줄거나 끊길 수 있어요.";
  const pane = (v) => `data-pane="${v}"`;
  utilPage(utilById.compound, `<div class="cmp">
<fieldset class="seg cmp-tab"><legend>무엇을 계산할까요?</legend><label><input type="radio" name="tab" value="cmp" checked><span>복리 계산기</span></label><label><input type="radio" name="tab" value="div"><span>배당 계산기</span></label></fieldset>
<form class="dd-form pay-form avg-form cmp-form" ${pane("cmp")} autocomplete="off" novalidate>
  <div class="row2">
    <label><span>초기 원금 (원)</span><input name="p0" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 10,000,000"><small class="cmp-kr" data-kr="p0"></small></label>
    <label><span>매달 적립금 (원)</span><input name="pmt" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 500,000"><small class="cmp-kr" data-kr="pmt"></small></label>
  </div>
  <div class="row2">
    <label><span>연 수익률 (%)</span><input name="rate" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 7"></label>
    <label><span>기간 (년)</span><input name="years" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 20"></label>
  </div>
  <div class="dca-quick" role="group" aria-label="기간 빠르게 고르기">${[5, 10, 20, 30].map((y) => `<button type="button" class="chip" data-years="${y}">${y}년</button>`).join("")}</div>
  <div class="cmp-segs"><fieldset class="seg"><legend>복리 주기</legend><label><input type="radio" name="freq" value="m" checked><span>월복리</span></label><label><input type="radio" name="freq" value="y"><span>연복리</span></label></fieldset>
  <fieldset class="seg"><legend>적립 시점</legend><label><input type="radio" name="timing" value="end" checked><span>월말</span></label><label><input type="radio" name="timing" value="begin"><span>월초</span></label></fieldset></div>
  <label><span>물가상승률 (%) <small class="hint">(선택) 넣으면 지금 돈 가치로 바꾼 실질 가치까지</small></span><input name="infl" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 2.5"></label>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-reset>처음 값으로</button></div>
</form>
<div class="dd-result pay-result cmp-result" ${pane("cmp")} aria-live="polite"></div>
<form class="dd-form pay-form avg-form div-form" ${pane("div")} hidden autocomplete="off" novalidate>
  <fieldset class="seg"><legend>무엇을 알고 싶나요?</legend><label><input type="radio" name="dmode" value="fwd" checked><span>투자금 → 월 배당</span></label><label><input type="radio" name="dmode" value="need"><span>월 배당 목표 → 필요 투자금</span></label></fieldset>
  <label data-dm="fwd"><span>투자금 (원)</span><input name="amt" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 100,000,000"><small class="cmp-kr" data-kr="amt"></small></label>
  <div class="div-need" data-dm="need" hidden>
    <label><span>받고 싶은 월 배당 (원)</span><input name="target" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 1,000,000"><small class="cmp-kr" data-kr="target"></small></label>
    <fieldset class="seg"><legend>이 금액은</legend><label><input type="radio" name="basis" value="post" checked><span>세후 (통장에 들어오는 돈)</span></label><label><input type="radio" name="basis" value="pre"><span>세전</span></label></fieldset>
  </div>
  <label><span>배당률 (연 %) <small class="hint">1년 배당금 ÷ 주가</small></span><input name="yld" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 5"></label>
  <div class="dca-quick" role="group" aria-label="배당률 빠르게 고르기">${[3, 4, 5, 6, 8, 10].map((y) => `<button type="button" class="chip" data-yld="${y}">${y}%</button>`).join("")}</div>
  <fieldset class="seg"><legend>배당 세금</legend><label><input type="radio" name="tax" value="kr" checked><span>15.4% (국내 주식·ETF)</span></label><label><input type="radio" name="tax" value="us"><span>15% (미국 주식)</span></label><label><input type="radio" name="tax" value="none"><span>세전으로 보기</span></label></fieldset>
  <label class="check"><input type="checkbox" name="reinv"> 받은 배당을 다시 투자(재투자)하면 몇 년 뒤 월 배당은?</label>
  <div class="row2" data-reinv hidden>
    <label><span>재투자 기간 (년)</span><input name="ryears" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 10"></label>
    <label><span>매달 추가 투자 (원, 선택)</span><input name="radd" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 500,000"><small class="cmp-kr" data-kr="radd"></small></label>
  </div>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-reset>처음 값으로</button></div>
</form>
<div class="dd-result pay-result div-result" ${pane("div")} hidden aria-live="polite"></div>
<div class="dca-chart cmp-chart" hidden><div class="sq-chips dca-chips cmp-chips"></div><svg class="dca-svg cmp-svg" role="img" aria-label="원금 대비 자산 그래프" xmlns="http://www.w3.org/2000/svg"></svg><div class="sq-legend dca-legend cmp-legend" aria-hidden="true"></div></div>
<p class="sq-warn" role="note">${esc(CMP_WARN)}</p>
</div>`, {
    scripts: ["compound-calc.js", "t-cmp.js"], fileTool: false,
    after: `<h2 class="dd-h">계산 검증 (손계산·엑셀 FV와 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex cmp-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">이 계산기는 달마다 이자를 붙여 가며 굴리는 방식으로 계산해요. 사이트를 만들 때마다 위 손계산·엑셀 FV 공식·따로 만든 계산(파이썬)과 같은지, 원금·적립금·수익률·기간·복리 주기·적립 시점을 바꾼 ${grid}가지 조합이 엑셀 FV 공식과 같은지 자동으로 확인해요.</p>
<section class="prose pay-src" aria-labelledby="cmp-src-h"><h2 id="cmp-src-h">배당 세금 기준·출처 (확인일 ${esc(RU.checked)})</h2>
<ul>${RU.sources.map((x) => `<li><b>${esc(x.name)}</b> — <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.by)}<span class="sr"> (새 창, 외부 사이트)</span></a> · ${esc(x.date)}${x.check === "2차" ? " · <small>공식 원문 대신 언론 안내로 확인</small>" : ""}</li>`).join("")}</ul>
<p class="hint">이 계산기에 넣지 않은 것: 금융소득 종합과세(연 2천만 원 초과분), 2026년부터 생긴 고배당기업 배당소득 분리과세 특례, ISA·연금계좌 비과세·과세이연, 건강보험료, 배당 성장과 주가 변동. 실제 세금은 증권사 배당 명세서나 국세청 홈택스(국번 없이 126)에서 확인하세요.</p></section>`
  });
}

// P2-56 손절·익절·포지션 계산기: 계산식은 src/assets/pos-calc.js 한 벌(화면 t-pos.js와 아래 대조가 같은 파일을 vm으로 씀)
// 흐름: 방향(롱|숏)·단위 → 진입가·손절(가격|%)·익절(가격|%|R) → 계좌·감당할 손실(%|금액)·환율·수수료 → 수량·포지션·손익·R:R·본전 승률 → 가격 사다리 → 한 줄 복사 → 다음 툴
// 빌드 때 ① 손계산 7건(롱·숏·소수 주식·수수료·레버리지·오류) ② 성질 격자(수량이 손실 한도를 넘지 않고 1단위 더 사면 넘는지, 본전 승률 × (1 + R) = 1 등)와 대조하고, 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "pos-calc.js"), "utf8"), ctx);
  const PC = ctx.POSCALC;
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!(got === want || (typeof got === "number" && typeof want === "number" && near(got, want)))) throw new Error(`P2-56 「${name}」 계산 불일치: ${got} ≠ ${want}`); };
  const pc = (o) => { const r = PC.calc(o); if (r.err) throw new Error(`P2-56 계산 실패 ${r.err} ${JSON.stringify(o)}`); return r; };
  // 손계산 1 (롱·원): 진입 50,000 손절 47,500 익절 57,500, 계좌 1,000만 원 × 1% = 100,000원 ÷ 1주 손실 2,500원 = 40주
  //   포지션 2,000,000원(20%), 손절 −100,000원, 익절 7,500 × 40 = +300,000원, R = 7,500 ÷ 2,500 = 3, 본전 승률 1 ÷ 4 = 25%
  const h1 = pc({ dir: "long", entry: 50000, stop: 47500, target: 57500, account: 10000000, riskPct: 0.01 });
  chk("손계산1 수량", h1.n, 40); chk("손계산1 포지션", h1.pos, 2000000); chk("손계산1 비중", h1.weight, 0.2); chk("손계산1 손실", h1.loss, 100000); chk("손계산1 이익", h1.gain, 300000); chk("손계산1 R", h1.rr, 3); chk("손계산1 본전 승률", h1.be, 0.25); chk("손계산1 손절 %", h1.stopPct, -0.05);
  // 손계산 2 (숏·달러): 진입 $100 손절 $105, 목표 2R → $100 − 2 × $5 = $90. 계좌 $20,000 × 2% = $400 ÷ $5 = 80주
  //   포지션 $8,000(40%), 손절 −$400, 익절 $10 × 80 = +$800, R 2, 본전 승률 1 ÷ 3 = 33.33%
  const h2 = pc({ dir: "short", entry: 100, stop: 105, targetR: 2, account: 20000, riskPct: 0.02 });
  chk("손계산2 익절가", h2.target, 90); chk("손계산2 수량", h2.n, 80); chk("손계산2 포지션", h2.pos, 8000); chk("손계산2 손실", h2.loss, 400); chk("손계산2 이익", h2.gain, 800); chk("손계산2 R", h2.rr, 2); chk("손계산2 본전 승률", h2.be, 1 / 3);
  // 손계산 3 (숏·원·정수 내림): 진입 30,000 손절 5% → 31,500, 목표 2R → 27,000. 2,000만 원 × 1% = 200,000 ÷ 1,500 = 133.33 → 133주
  //   포지션 3,990,000원(19.95%), 손절 −199,500원, 익절 3,000 × 133 = +399,000원
  const h3 = pc({ dir: "short", entry: 30000, stopPct: 0.05, targetR: 2, account: 20000000, riskPct: 0.01 });
  chk("손계산3 손절가", h3.stop, 31500); chk("손계산3 익절가", h3.target, 27000); chk("손계산3 계산값", h3.exact, 400 / 3); chk("손계산3 수량", h3.n, 133); chk("손계산3 포지션", h3.pos, 3990000); chk("손계산3 비중", h3.weight, 0.1995); chk("손계산3 손실", h3.loss, 199500); chk("손계산3 이익", h3.gain, 399000);
  // 손계산 4 (소수 주식·달러, 계좌는 원): 진입 $250, 손절 4% → $240, 목표 10% → $275. 계좌 5,000,000원 ÷ 1,400 = $3,571.43, 감당할 손실 49,000원 ÷ 1,400 = $35
  //   $35 ÷ $10 = 3.5주(정수면 3주), 포지션 $875 = 1,225,000원(24.5%), 손절 −$35(−49,000원), 익절 $25 × 3.5 = +$87.5(122,500원), R 2.5, 본전 승률 1 ÷ 3.5 = 28.57%
  const o4 = { dir: "long", entry: 250, stopPct: 0.04, targetPct: 0.1, account: 5000000, acctKrw: true, fx: 1400, riskAmt: 49000, frac: true };
  const h4 = pc(o4), h4i = pc({ ...o4, frac: false });
  chk("손계산4 손절가", h4.stop, 240); chk("손계산4 익절가", h4.target, 275); chk("손계산4 손실 한도", h4.budget, 35); chk("손계산4 소수 수량", h4.n, 3.5); chk("손계산4 포지션", h4.pos, 875); chk("손계산4 포지션 원", h4.pos * 1400, 1225000); chk("손계산4 비중", h4.weight, 0.245);
  chk("손계산4 손실", h4.loss, 35); chk("손계산4 이익", h4.gain, 87.5); chk("손계산4 이익 원", h4.gain * 1400, 122500); chk("손계산4 R", h4.rr, 2.5); chk("손계산4 본전 승률", h4.be, 1 / 3.5); chk("손계산4 정수 수량", h4i.n, 3); chk("손계산4 정수 손실", h4i.loss, 30);
  // 손계산 5 (수수료 0.1%, 사고 팔 때 각각): 진입 10,000 손절 9,500 익절 11,000, 1,000만 원 × 1% = 100,000원
  //   1주 손절 손실 = 500 + 0.001 × (10,000 + 9,500) = 519.5원 → 100,000 ÷ 519.5 = 192.49 → 192주, 손절 −192 × 519.5 = −99,744원
  //   1주 익절 이익 = 1,000 − 0.001 × (10,000 + 11,000) = 979원 → +187,968원, R = 979 ÷ 519.5 = 1.8845, 본전 승률 519.5 ÷ 1,498.5 = 34.67% (수수료 없으면 200주, R 2)
  const h5 = pc({ dir: "long", entry: 10000, stop: 9500, target: 11000, account: 10000000, riskPct: 0.01, fee: 0.001 }), h5n = pc({ dir: "long", entry: 10000, stop: 9500, target: 11000, account: 10000000, riskPct: 0.01 });
  chk("손계산5 1주 손실", h5.loss1, 519.5); chk("손계산5 수량", h5.n, 192); chk("손계산5 손실", h5.loss, 99744); chk("손계산5 1주 이익", h5.gain1, 979); chk("손계산5 이익", h5.gain, 187968); chk("손계산5 R", h5.rr, 979 / 519.5); chk("손계산5 본전 승률", h5.be, 519.5 / 1498.5); chk("손계산5 수수료 없을 때 수량", h5n.n, 200); chk("손계산5 가격 R", h5.rrGross, 2);
  // 손계산 6 (레버리지 경고): 진입 $50 손절 $49.8(소수 오차로 0.2000…03), $10,000 × 1% = $100 ÷ $0.2 = 500주 → $25,000(250%) > 계좌. 현금으로는 $10,000 ÷ $50 = 200주
  const h6 = pc({ dir: "long", entry: 50, stop: 49.8, target: 51, account: 10000, riskPct: 0.01 });
  chk("손계산6 수량", h6.n, 500); chk("손계산6 비중", h6.weight, 2.5); chk("손계산6 레버리지", h6.lev, true); chk("손계산6 현금 한도", h6.cashMax, 200); chk("손계산1 레버리지 아님", h1.lev, false);
  // 손계산 7 (오류 안내): 숏인데 손절가 < 진입가, 롱·숏 익절 방향, 감당할 손실 100원 < 1주 손실 2,500원, 계좌가 원인데 환율 없음, 숏 목표가 0 이하
  chk("오류 숏 손절 방향", PC.calc({ dir: "short", entry: 100, stop: 95, target: 90, account: 10000, riskPct: 0.01 }).err, "stopSide");
  chk("오류 숏 익절 방향", PC.calc({ dir: "short", entry: 100, stop: 105, target: 110, account: 10000, riskPct: 0.01 }).err, "targetSide");
  chk("오류 롱 익절 방향", PC.calc({ dir: "long", entry: 100, stop: 95, target: 99, account: 10000, riskPct: 0.01 }).err, "targetSide");
  chk("오류 1주도 못 삼", PC.calc({ dir: "long", entry: 50000, stop: 47500, account: 10000000, riskAmt: 100 }).err, "zero");
  chk("오류 환율 없음", PC.calc({ ...o4, fx: null }).err, "fx");
  chk("오류 숏 목표가 0 이하", PC.calc({ dir: "short", entry: 100, stop: 150, targetR: 3, account: 10000, riskPct: 0.01 }).err, "targetNeg");
  // 성질 격자: 방향 2 × 진입가 4 × 손절 % 4 × 목표 R 3 × 위험 % 3 × 수수료 3 × 소수 주식 2
  let grid = 0;
  for (const dir of ["long", "short"]) for (const entry of [3.17, 48.5, 731.25, 61800]) for (const sp of [0.003, 0.02, 0.075, 0.3]) for (const tR of [0.5, 2, 3.7]) for (const rp of [0.005, 0.01, 0.02]) for (const fee of [0, 0.00015, 0.0025]) for (const frac of [false, true]) {
    const d = dir === "long" ? 1 : -1;
    if (d < 0 && sp * tR >= 1) continue;
    const r = PC.calc({ dir, entry, stopPct: sp, targetR: tR, account: 25000000, riskPct: rp, fee, frac });
    const tag = `격자 ${dir}/${entry}/${sp}/${tR}/${rp}/${fee}/${frac}`;
    if (r.err === "zero") { if (!(r.loss1 * (frac ? 1e-6 : 1) > r.budget)) throw new Error(`P2-56 ${tag} 0주 판정 불일치`); grid++; continue; }
    if (r.err) throw new Error(`P2-56 ${tag} 계산 실패 ${r.err}`);
    const step = frac ? 1e-6 : 1;
    chk(`${tag} 손절가`, r.stop, entry * (1 - d * sp)); chk(`${tag} 익절가`, r.target, entry + d * tR * entry * sp);
    if (!(r.loss <= r.budget * (1 + 1e-9))) throw new Error(`P2-56 ${tag} 손실이 한도를 넘음`);
    if (!((r.n + step) * r.loss1 > r.budget * (1 - 1e-9))) throw new Error(`P2-56 ${tag} 한 단위 더 살 수 있는데 내림`);
    if (fee === 0) chk(`${tag} R`, r.rr, tR);
    if (r.be != null) chk(`${tag} 본전 승률`, r.be * (1 + r.rr), 1);
    chk(`${tag} 포지션`, r.pos, r.n * entry); chk(`${tag} 이익`, r.gain, r.n * (entry * sp * tR - fee * (2 * entry + d * entry * sp * tR)));
    grid++;
  }
  const wn = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`, dl = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const q = (n) => `${n.toLocaleString("ko-KR", { maximumFractionDigits: 6 })}주`, pp = (r) => `${(r * 100).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}%`, rr = (r) => `1 : ${r.toFixed(2)}`;
  const EXR = [
    ["롱 · 원", "진입 50,000원, 손절 47,500원, 익절 57,500원, 계좌 10,000,000원, 감당할 손실 1%", "100,000 ÷ 2,500", `<b>${q(h1.n)}</b> · 포지션 ${wn(h1.pos)}(${pp(h1.weight)}) · 손절 −${wn(h1.loss)} · 익절 +${wn(h1.gain)} · 손익비 ${rr(h1.rr)} · 본전 승률 ${pp(h1.be)}`],
    ["숏 · 달러 · 목표 R", "진입 $100, 손절 $105, 목표 2R, 계좌 $20,000, 감당할 손실 2%", "$400 ÷ $5, 익절가 100 − 2 × 5", `<b>${q(h2.n)}</b> · 익절가 ${dl(h2.target)} · 포지션 ${dl(h2.pos)}(${pp(h2.weight)}) · 손절 −${dl(h2.loss)} · 익절 +${dl(h2.gain)} · 본전 승률 ${pp(h2.be)}`],
    ["숏 · 원 · 정수 내림", "진입 30,000원, 손절 5%, 목표 2R, 계좌 20,000,000원, 감당할 손실 1%", "200,000 ÷ 1,500 = 133.33 → 내림", `<b>${q(h3.n)}</b> · 손절가 ${wn(h3.stop)} · 익절가 ${wn(h3.target)} · 포지션 ${wn(h3.pos)}(${pp(h3.weight)}) · 손절 −${wn(h3.loss)} · 익절 +${wn(h3.gain)}`],
    ["소수 주식 · 달러 · 계좌 원", "진입 $250, 손절 4%, 목표 10%, 계좌 5,000,000원, 감당할 손실 49,000원, 환율 1,400원", "49,000 ÷ 1,400 = $35 → $35 ÷ $10", `<b>${q(h4.n)}</b> (정수면 ${q(h4i.n)}) · 포지션 ${dl(h4.pos)} = ${wn(h4.pos * 1400)}(${pp(h4.weight)}) · 손절 −${wn(h4.loss * 1400)} · 익절 +${wn(h4.gain * 1400)} · 손익비 ${rr(h4.rr)}`],
    ["수수료 0.1%", "진입 10,000원, 손절 9,500원, 익절 11,000원, 계좌 10,000,000원, 1%, 수수료 사고 팔 때 0.1%씩", "1주 손실 500 + 0.001 × 19,500 = 519.5 → 100,000 ÷ 519.5", `<b>${q(h5.n)}</b> (수수료 없으면 ${q(h5n.n)}) · 손절 −${wn(h5.loss)} · 익절 +${wn(h5.gain)} · 손익비 ${rr(h5.rr)} · 본전 승률 ${pp(h5.be)}`],
    ["레버리지 경고", "진입 $50, 손절 $49.80, 계좌 $10,000, 감당할 손실 1%", "$100 ÷ $0.20", `<b>${q(h6.n)}</b> · 포지션 ${dl(h6.pos)} = 계좌의 ${pp(h6.weight)} → 레버리지 필요 경고, 현금으로는 ${q(h6.cashMax)}`],
    ["방향 오류", "숏인데 진입 $100, 손절 $95", "숏은 오르면 손해", "<b>오류 안내</b> · 숏은 손절가가 진입가보다 높아야 해요"],
  ];
  const POS_WARN = "계산 결과는 참고용이에요. 투자 권유나 매매 추천이 아니에요. 손절가를 정해도 갭 하락·상승, 거래 정지, 급변동 때는 손절가보다 훨씬 불리한 가격에 체결될 수 있어요. 레버리지(신용·미수·마진)와 공매도는 원금보다 큰 손실이 날 수 있어요.";
  utilPage(utilById.possize, `<div class="pos">
<form class="dd-form pay-form avg-form pos-form" autocomplete="off" novalidate>
  <fieldset class="seg pos-dir"><legend>방향</legend><label><input type="radio" name="dir" value="long" checked><span>롱 (매수 · 오르면 이익)</span></label><label><input type="radio" name="dir" value="short"><span>숏 (공매도 · 내리면 이익)</span></label></fieldset>
  <p class="hint pos-side" data-side></p>
  <div class="avg-opts"><fieldset class="seg"><legend>가격 단위</legend><label><input type="radio" name="unit" value="krw" checked><span>원 (₩)</span></label><label><input type="radio" name="unit" value="usd"><span>달러 ($)</span></label></fieldset>
  <label class="check avg-frac"><input type="checkbox" name="frac"> 소수 주식 허용 (소수점 수량)</label></div>
  <label><span>진입가 <i data-u></i> <small class="hint">사는(숏이면 파는) 가격</small></span><input name="entry" type="text" inputmode="decimal" autocomplete="off"></label>
  <div class="row2 pos-lv2">
    <div class="pos-in"><fieldset class="seg pos-mini"><legend>손절 <i data-su></i></legend><label><input type="radio" name="smode" value="price" checked><span>가격</span></label><label><input type="radio" name="smode" value="pct"><span>%</span></label></fieldset><input name="stop" type="text" inputmode="decimal" autocomplete="off" aria-label="손절가 또는 손절 %"></div>
    <div class="pos-in"><fieldset class="seg pos-mini"><legend>익절 <i data-tu></i> <small class="hint">(선택)</small></legend><label><input type="radio" name="tmode" value="price" checked><span>가격</span></label><label><input type="radio" name="tmode" value="pct"><span>%</span></label><label><input type="radio" name="tmode" value="r"><span>R</span></label></fieldset><input name="target" type="text" inputmode="decimal" autocomplete="off" aria-label="익절가, 목표 % 또는 목표 R 배수"></div>
  </div>
  <div class="dca-quick" role="group" aria-label="목표 손익비(R 배수) 빠르게 고르기">${[1, 1.5, 2, 3].map((x) => `<button type="button" class="chip" data-tq="${x}">목표 ${x}R</button>`).join("")}</div>
  <div class="avg-opts" data-usd hidden><fieldset class="seg"><legend>계좌 금액 단위</legend><label><input type="radio" name="acur" value="usd" checked><span>달러</span></label><label><input type="radio" name="acur" value="krw"><span>원</span></label></fieldset></div>
  <div class="row2">
    <label><span>계좌 금액 <i data-acct-u></i></span><input name="acct" type="text" inputmode="decimal" autocomplete="off"></label>
    <label data-usd hidden><span>환율 (원/달러) <small class="hint" data-fx-hint></small></span><input name="fx" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 1,400"></label>
  </div>
  <div class="pos-in"><fieldset class="seg pos-mini"><legend>감당할 손실 <i data-risk-u></i></legend><label><input type="radio" name="rmode" value="pct" checked><span>계좌의 %</span></label><label><input type="radio" name="rmode" value="amt"><span>금액</span></label></fieldset><input name="risk" type="text" inputmode="decimal" autocomplete="off" aria-label="감당할 손실"></div>
  <div class="dca-quick" role="group" aria-label="감당할 손실 빠르게 고르기">${[0.5, 1, 2].map((x) => `<button type="button" class="chip" data-rq="${x}">계좌의 ${x}%</button>`).join("")}</div>
  <label><span>수수료 (%) <small class="hint">(선택) 사고 팔 때 각각 드는 비율</small></span><input name="fee" type="text" inputmode="decimal" autocomplete="off" placeholder="예: 0.25"></label>
  <div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-reset>모두 지우기</button></div>
</form>
<div class="dd-result pay-result avg-result pos-result" aria-live="polite"></div>
<div class="avg-chart pos-chart" hidden><svg class="avg-svg pos-svg" role="img" aria-label="가격 사다리" xmlns="http://www.w3.org/2000/svg"></svg></div>
<p class="sq-warn" role="note">${esc(POS_WARN)}</p>
</div>`, {
    scripts: ["pos-calc.js", "t-pos.js"], fileTool: false,
    after: `<h2 class="dd-h">계산 예시 (손계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table avg-ex pos-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${EXR.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">수량 = 감당할 손실 ÷ 1주 손절 손실(|진입가 − 손절가| + 수수료), 정수 주는 내림, 소수 주식은 소수 6자리에서 내림. 손익비(R:R) = 1주 익절 이익 ÷ 1주 손절 손실, 본전 승률 = 1 ÷ (1 + R). 사이트를 만들 때마다 위 손계산과, 방향·가격·손절 %·목표 R·위험 %·수수료·소수 주식을 바꾼 ${grid}가지 조합에서 「손실이 한도를 넘지 않고, 한 단위 더 사면 넘는지」를 자동으로 확인해요.</p>`
  });
}

utilPage(utilById.qr, `<div class="qr">
  <fieldset class="seg qr-types"><legend>무엇을 담을까요?</legend>
    <label><input type="radio" name="type" value="link" checked><span>링크</span></label><label><input type="radio" name="type" value="text"><span>글</span></label><label><input type="radio" name="type" value="wifi"><span>와이파이</span></label><label><input type="radio" name="type" value="vcard"><span>연락처</span></label><label><input type="radio" name="type" value="sms"><span>문자</span></label>
  </fieldset>
  <div class="qr-main">
    <div class="qr-form">
      <div class="qr-pane" data-pane="link"><label>링크 주소<input name="url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="예: www.example.com/menu"></label><p class="hint">https://를 빼고 넣으면 자동으로 붙여요.</p></div>
      <div class="qr-pane" data-pane="text" hidden><label>담을 글<textarea name="text" class="qr-ta" rows="4" maxlength="3000" placeholder="예: 3층 회의실은 엘리베이터에서 내려 오른쪽이에요."></textarea></label><p class="hint">글은 QR코드를 찍은 휴대폰 화면에 그대로 보여요. 한글은 한 글자에 3바이트를 써요.</p></div>
      <div class="qr-pane" data-pane="wifi" hidden>
        <label>와이파이 이름 (SSID)<input name="ssid" autocomplete="off" spellcheck="false" placeholder="예: cafe_5G"></label>
        <label>보안 방식<select name="wsec"><option value="WPA" selected>WPA·WPA2·WPA3 (대부분의 공유기)</option><option value="WEP">WEP (아주 오래된 공유기)</option><option value="nopass">비밀번호 없음</option></select></label>
        <label class="qr-pwrow">비밀번호<span class="qr-pw"><input name="wpass" type="password" autocomplete="off" spellcheck="false"><button type="button" class="btn ghost" data-pwtoggle aria-pressed="false">보기</button></span></label>
        <label class="check"><input type="checkbox" name="whidden"> 숨긴 네트워크 (와이파이 목록에 이름이 안 보여요)</label>
        <p class="hint">대소문자와 띄어쓰기까지 공유기에 적힌 것과 똑같이 넣어 주세요. 세미콜론(;)이나 쉼표 같은 특수문자도 그대로 넣으면 알아서 처리해요.</p>
      </div>
      <div class="qr-pane" data-pane="vcard" hidden>
        <div class="row2"><label>성<input name="vlast" autocomplete="off" placeholder="홍"></label><label>이름<input name="vfirst" autocomplete="off" placeholder="길동"></label></div>
        <div class="row2"><label>휴대폰<input name="vtel" type="tel" inputmode="tel" autocomplete="off" placeholder="010-1234-5678"></label><label>회사 전화<input name="vwork" type="tel" inputmode="tel" autocomplete="off" placeholder="02-123-4567"></label></div>
        <label>이메일<input name="vmail" type="email" inputmode="email" autocomplete="off" spellcheck="false" placeholder="name@example.com"></label>
        <div class="row2"><label>회사<input name="vorg" autocomplete="off" placeholder="세화산업"></label><label>직책·부서<input name="vtitle" autocomplete="off" placeholder="영업팀 과장"></label></div>
        <label>웹사이트<input name="vurl" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="www.example.com"></label>
        <label>주소<input name="vadr" autocomplete="off" placeholder="서울시 중구 세종대로 110"></label>
        <p class="hint">명함 QR(vCard 3.0)이에요. 찍으면 휴대폰이 「연락처에 추가」를 띄워요. 비운 칸은 넣지 않아요.</p>
      </div>
      <div class="qr-pane" data-pane="sms" hidden>
        <label>받는 번호<input name="snum" type="tel" inputmode="tel" autocomplete="off" placeholder="010-1234-5678"></label>
        <label>문자 내용 (선택)<textarea name="smsg" class="qr-ta" rows="3" maxlength="1000" placeholder="예: 예약 문의합니다."></textarea></label>
        <p class="hint">찍으면 문자 앱이 이 번호와 내용으로 열려요. 보내기는 찍은 사람이 직접 눌러요.</p>
      </div>
      <details class="qr-style">
        <summary>꾸미기 · 색 · 로고 · 오류 정정</summary>
        <div class="tk-opts">
          <div class="qr-colors"><label class="qr-color">QR 색<input type="color" name="fg" value="#000000"></label><label class="qr-color">배경색<input type="color" name="bg" value="#ffffff"></label><button type="button" class="btn ghost qr-sbtn" data-swap-color>색 맞바꾸기</button><button type="button" class="btn ghost qr-sbtn" data-reset-color>검정·흰색으로</button></div>
          <p class="tk-warn qr-cwarn" role="status" hidden></p>
          <label>여백 <output class="qr-m-out">4칸</output><input type="range" name="margin" min="0" max="8" step="1" value="4"></label>
          <div class="qr-logo"><span class="qr-logo-h">가운데 로고</span>
            <div class="qr-logo-row"><label class="btn ghost qr-sbtn qr-logo-btn">내 이미지 넣기<input type="file" name="logo" class="sr" accept="image/png,image/jpeg,image/webp,image/svg+xml"></label><span class="qr-logo-name hint">없음</span><button type="button" class="btn ghost qr-sbtn" data-logo-rm hidden>로고 빼기</button></div>
            <div class="qr-logo-opts" hidden>
              <label>로고 크기 <output class="qr-l-out">18%</output><input type="range" name="logosize" min="10" max="24" step="1" value="18"></label>
              <label class="check"><input type="checkbox" name="plate" checked> 로고 뒤를 배경색으로 비우기 (권장)</label>
            </div>
            <p class="hint">PNG·JPG·WEBP·SVG · 10MB까지. 로고는 QR 너비의 24%까지만 키울 수 있어요. 로고가 가린 부분은 오류 정정으로 복구해요.</p>
          </div>
          <fieldset class="seg"><legend>오류 정정 (가려지거나 더러워져도 읽히는 정도)</legend>
            <label><input type="radio" name="ecl" value="L"><span>L 7%</span></label><label><input type="radio" name="ecl" value="M" checked><span>M 15%</span></label><label><input type="radio" name="ecl" value="Q"><span>Q 25%</span></label><label><input type="radio" name="ecl" value="H"><span>H 30%</span></label>
          </fieldset>
          <p class="hint qr-ecl-note" hidden>로고가 있어서 가장 높은 H로 맞췄어요. 로고를 빼면 원래대로 돌아가요.</p>
        </div>
      </details>
    </div>
    <div class="qr-out">
      <div class="qr-preview"><canvas class="qr-canvas" width="640" height="640" role="img" aria-label="QR코드 미리보기" hidden></canvas><p class="qr-empty">링크 주소를 넣으면 QR코드가 바로 만들어져요.</p></div>
      <p class="qr-info hint" aria-live="polite"></p>
      <p class="tk-msg qr-err" role="alert" hidden></p>
      <p class="tk-msg note qr-warn" hidden></p>
      ${fnameField("qr-fname", "qr-링크", ["png", "svg"])}
      <label class="qr-size">PNG 크기<select name="pngsize"><option value="256">256px (메신저)</option><option value="512">512px</option><option value="1024" selected>1024px (보통)</option><option value="2048">2048px (인쇄)</option></select></label>
      <div class="qr-actions tk-acts"><button type="button" class="btn big" data-png data-dl-for="qr-fname" disabled>PNG 저장</button><button type="button" class="btn ghost" data-svg disabled>SVG 저장</button><button type="button" class="btn ghost" data-copy disabled>이미지 복사</button>
      </div>
      <p class="hint">저장하기 전에 휴대폰 카메라로 화면의 QR을 한 번 찍어 보세요. SVG는 크기를 키워도 깨지지 않아 인쇄소·디자인 프로그램에 좋아요.</p>
    </div>
  </div>
  <section class="qr-cardsec" hidden aria-labelledby="qr-card-h">
    <h2 id="qr-card-h" class="qr-card-h">와이파이 안내 카드 (A6 인쇄)</h2>
    <p class="hint">가게·사무실·숙소 벽이나 테이블에 붙일 카드예요. A6(105×148mm, 엽서 크기)에 맞춰 인쇄해요.</p>
    <div class="qr-cardopts">
      <label>가게 이름 (선택)<input name="cshop" autocomplete="off" maxlength="30" placeholder="예: 세화 카페"></label>
      <label>안내 문구<input name="cguide" autocomplete="off" maxlength="60" value="휴대폰 카메라로 QR코드를 비추고, 뜨는 알림을 누르면 바로 연결돼요."></label>
      <label class="check"><input type="checkbox" name="cshowpw" checked> 카드에 비밀번호 글자도 보이기</label>
    </div>
    <div class="qr-card" aria-label="와이파이 안내 카드 미리보기"></div>
    <button type="button" class="btn big" data-print disabled>인쇄하기</button>
    <p class="hint">인쇄 창에서 용지를 A6로 고르세요. A6가 없으면 A4에 「실제 크기(100%)」로 인쇄한 뒤 잘라 쓰면 돼요. 비밀번호 글자를 숨겨도 QR코드에는 비밀번호가 들어 있어요.</p>
  </section>
  <p class="safe">입력한 내용과 로고 이미지는 서버로 보내지 않습니다. 지금 쓰는 브라우저 안에서만 QR코드를 만들어요.</p>
  <p class="hint qr-lic">QR코드 부호화: qrcode-generator (MIT) · <a href="${u("/licenses/")}">오픈소스 고지</a> · QR Code는 DENSO WAVE의 등록상표예요.</p>
</div>
<div class="tk-msg" role="alert" hidden></div>`, { vendor: ["qrcode-generator/qrcode.js"], scripts: ["t-qr.js"], fileTool: false });

// 글자수 세기 (입력 → 결과 → 결과 복사 → 다음 툴)
utilPage(utilById.charcount, `<label for="cc-text" class="sr">글자수를 셀 글</label>
<textarea id="cc-text" class="cc-text" rows="10" placeholder="여기에 글을 붙여 넣거나 입력하세요. 입력한 글은 저장하지 않아요." autocomplete="off" spellcheck="false"></textarea>
<dl class="cc-stats" aria-live="polite">
  <div class="main"><dt>공백 포함</dt><dd><b data-out="all">0</b>자</dd></div>
  <div class="main"><dt>공백 제외</dt><dd><b data-out="noSpace">0</b>자</dd></div>
  <div><dt>한글 2바이트 기준</dt><dd><b data-out="kr2">0</b>바이트</dd></div>
  <div><dt>UTF-8</dt><dd><b data-out="utf8">0</b>바이트</dd></div>
  <div><dt>줄</dt><dd><b data-out="lines">0</b></dd></div>
  <div><dt>단락</dt><dd><b data-out="paras">0</b></dd></div>
  <div><dt>단어(띄어쓰기 기준)</dt><dd><b data-out="words">0</b></dd></div>
</dl>
<div class="cc-tools"><label>목표 글자수(선택)<input name="limit" type="number" min="0" max="1000000" inputmode="numeric" placeholder="예: 1000"></label></div>
<div class="tk-acts"><button type="button" class="btn ghost" data-copy>결과 복사</button><button type="button" class="btn ghost" data-clear>글 지우기</button></div>
<p class="cc-limit" hidden></p>
<p class="hint">읽는 데 걸리는 시간·발표 시간·원고지 매수는 <a href="${u(utilById.readtime.path)}">읽기 시간 계산기</a>, PDF에서 복사해 줄바꿈이 깨진 글은 <a href="${u(utilById.linebreak.path)}">줄바꿈 제거 · 공백 정리</a>에서 먼저 다듬어 보세요.</p>
<p class="safe">입력한 글은 서버로 전송하지 않고, 저장하지도 않습니다.</p>`, { scripts: ["t-text.js"], fileTool: false }); // P2-57 글쓰기 툴 서로 잇기

// P2-57 줄바꿈 제거 · 공백 정리: 변환식은 src/assets/text-clean.js 한 벌(화면 t-linebreak.js와 아래 대조가 같은 파일을 vm으로 씀)
// 흐름: 붙여 넣기 → 빠른 설정(PDF·한 줄·공백만) 또는 옵션 → 정리한 글(실시간) → 전후 글자수 표 → 복사 → 다음 툴
// 빌드 때 아래 전후 대조 사례(PDF 깨진 문단 포함)를 다시 돌려 기대값과 다르면 빌드를 멈추고, 같은 사례를 페이지에 표로 보여 줌
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "text-clean.js"), "utf8"), ctx);
  const TC = ctx.TEXTCLEAN;
  const ch = (n) => String.fromCharCode(n);
  const NB = ch(0xa0), ZW = ch(0x200b), BOM = ch(0xfeff), FW = ch(0x3000), ZWJ = ch(0x200d);
  const LB_CASES = [
    { name: "PDF 한글 문단", note: "문장 중간 줄바꿈은 붙이고, 마침표로 끝난 줄과 빈 줄(3줄 → 1줄)은 문단 경계로 남김", o: { join: "pdf" },
      a: "개인정보 처리방침은 이용자의 개인정보를\n어떻게 수집하고 이용하는지 설명합니다.\n이 문서는 2026년 11월부터\n적용됩니다.\n\n\n\n두 번째 문단은 여기서\n시작합니다.",
      b: "개인정보 처리방침은 이용자의 개인정보를 어떻게 수집하고 이용하는지 설명합니다.\n이 문서는 2026년 11월부터 적용됩니다.\n\n두 번째 문단은 여기서 시작합니다." },
    { name: "PDF 영문 하이픈 줄바꿈", note: "infor-|mation처럼 줄 끝 하이픈으로 끊긴 단어를 합치고, 마침표로 끝난 줄은 남김", o: { join: "pdf" },
      a: "Reading speed varies with the type of infor-\nmation and the reader's purpose. Most\nadults read silently at about 238 words\nper minute.\n\nA second para-\ngraph follows here.",
      b: "Reading speed varies with the type of information and the reader's purpose. Most adults read silently at about 238 words per minute.\n\nA second paragraph follows here." },
    { name: "PDF 한글 단어 중간 하이픈", note: "데이터베이-|스 → 데이터베이스(하이픈 빼고 띄어쓰기 없이)", o: { join: "pdf" },
      a: "관계형 데이터베이-\n스는 표 형태로 자료를 저장하고 SQL로\n조회합니다.",
      b: "관계형 데이터베이스는 표 형태로 자료를 저장하고 SQL로 조회합니다." },
    { name: "PDF 목록·번호", note: "• 1) 같은 머리 기호로 시작하는 줄은 앞 줄과 붙이지 않고, 항목 안에서 끊긴 줄만 붙임", o: { join: "pdf" },
      a: "준비물은 다음과 같습니다:\n• 신분증 사본\n•\t통장 사본 1부와\n재직 증명서\n1) 온라인 접수\n2) 방문 접수",
      b: "준비물은 다음과 같습니다:\n• 신분증 사본\n• 통장 사본 1부와 재직 증명서\n1) 온라인 접수\n2) 방문 접수" },
    { name: "PDF 빈 줄 없는 문단", note: "빈 줄이 없어도 다른 줄보다 눈에 띄게 짧은 줄(폭의 60% 미만)은 문단 끝으로 봄", o: { join: "pdf" },
      a: "빈 줄 없이 문단이 이어지는 PDF는 줄 길이로 문단 끝을 찾아요. 첫\n문단의 둘째 줄도 길이가 다른 줄과 비슷하게 이어지고 있어요 그래서\n짧은 줄에서 끝나요\n두 번째 문단은 바로 다음 줄에서 시작하지만 앞 줄이 짧아서 경계로\n보고 줄바꿈을 남겨 둡니다",
      b: "빈 줄 없이 문단이 이어지는 PDF는 줄 길이로 문단 끝을 찾아요. 첫 문단의 둘째 줄도 길이가 다른 줄과 비슷하게 이어지고 있어요 그래서 짧은 줄에서 끝나요\n두 번째 문단은 바로 다음 줄에서 시작하지만 앞 줄이 짧아서 경계로 보고 줄바꿈을 남겨 둡니다" },
    { name: "글자 단위로 끊긴 PDF", note: "「한글 줄은 띄어쓰기 없이 붙이기」를 켜면 예시입니|다 → 예시입니다", o: { join: "pdf", krNoSpace: true },
      a: "이 문서는 글자 단위로 줄이 바뀌는 PDF에서 복사한 예시입니\n다 단어 중간에서 끊겨도 붙여 줍니다",
      b: "이 문서는 글자 단위로 줄이 바뀌는 PDF에서 복사한 예시입니다 단어 중간에서 끊겨도 붙여 줍니다" },
    { name: "특수 공백·보이지 않는 문자", note: "BOM·제로폭 공백 삭제, NBSP·전각 공백·탭 → 공백, 연속 공백 1칸, 줄 앞뒤 공백 삭제. 이모지를 묶는 제로폭 결합자는 남김", o: { join: "none" },
      a: `${ZW}${BOM}  이름:\t홍길동  ${NB}${NB}나이:${FW}30세 \n\n\n\n  메모${ZW}입니다   \n👨${ZWJ}👩${ZWJ}👧 가족`,
      b: `이름: 홍길동 나이: 30세\n\n메모입니다\n👨${ZWJ}👩${ZWJ}👧 가족` },
    { name: "빈 줄 모두 지우기", note: "줄바꿈은 그대로 두고 빈 줄만 없앰", o: { join: "none", blank: "none" }, a: "첫째 줄\n\n\n둘째 줄\n\n셋째 줄", b: "첫째 줄\n둘째 줄\n셋째 줄" },
    { name: "한 줄로 (띄어쓰기)", note: "줄바꿈을 모두 띄어쓰기 1칸으로", o: { join: "space" }, a: "서울특별시 중구\n세종대로 110\n\n서울시청", b: "서울특별시 중구 세종대로 110 서울시청" },
    { name: "한 줄로 (모두 지우기)", note: "줄바꿈을 지우고 그대로 붙임(엔터 제거)", o: { join: "remove" }, a: "010-\n1234-\n5678", b: "010-1234-5678" },
  ];
  for (const c of LB_CASES) {
    const got = TC.clean(c.a, c.o);
    if (got !== c.b) throw new Error(`P2-57 줄바꿈 정리 「${c.name}」 대조 불일치:\n  결과 ${JSON.stringify(got)}\n  기대 ${JSON.stringify(c.b)}`);
  }
  const MK = { [NB]: "NBSP", [ZW]: "제로폭", [BOM]: "BOM", [FW]: "전각", "\t": "탭" };
  const vis = (s) => esc(s).replace(new RegExp(`[${NB}${ZW}${BOM}${FW}\t]`, "g"), (m) => `<i class="lb-mk">${MK[m]}</i>`).replace(/ (?=\n|$)/g, '<i class="lb-mk">·</i>').replace(/\n/g, '<i class="lb-nl" aria-hidden="true">↵</i>\n');
  const OPT_NAME = { pdf: "PDF 깨진 줄바꿈 복구", none: "줄바꿈 그대로", space: "띄어쓰기로 한 줄", remove: "모두 지워 붙이기" };
  const radio = (name, items, on) => items.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}"${v === on ? " checked" : ""}><span>${label}</span></label>`).join("");
  const check = (name, label, on = true) => `<label class="check"><input type="checkbox" name="${name}"${on ? " checked" : ""}> ${label}</label>`;
  utilPage(utilById.linebreak, `<div class="lb">
<label for="lb-in" class="lb-lab">정리할 글 <small class="hint">PDF·웹페이지·메신저에서 복사한 글을 붙여 넣으세요</small></label>
<textarea id="lb-in" class="cc-text lb-text" rows="8" placeholder="여기에 글을 붙여 넣으세요. 입력하는 동안 아래에 정리한 글이 바로 나와요." autocomplete="off" spellcheck="false"></textarea>
<div class="lb-presets" role="group" aria-label="빠른 설정"><button type="button" class="chip" data-preset="pdf">PDF 붙여넣기 정리</button><button type="button" class="chip" data-preset="line">한 줄로 만들기</button><button type="button" class="chip" data-preset="space">공백만 정리</button></div>
<div class="lb-opts">
  <fieldset class="seg"><legend>줄바꿈(엔터)</legend>${radio("join", [["pdf", "PDF 깨진 줄바꿈 복구"], ["none", "그대로"], ["space", "띄어쓰기로 바꿔 한 줄로"], ["remove", "모두 지워 붙이기"]], "pdf")}</fieldset>
  <details class="lb-more"><summary>세부 옵션 <small>빈 줄 · 공백 · 보이지 않는 문자 · 하이픈</small></summary><div class="lb-more-in">
  <fieldset class="seg lb-blank"><legend>빈 줄</legend>${radio("blank", [["keep", "그대로"], ["one", "여러 줄 → 1줄"], ["none", "모두 지우기"]], "one")}</fieldset>
  <fieldset class="lb-checks"><legend>공백·보이지 않는 문자</legend>${check("collapse", "연속 공백을 1칸으로")}${check("trim", "줄 앞뒤 공백 지우기")}${check("tabs", "탭을 공백으로")}${check("oddSpace", "전각 공백·NBSP를 일반 공백으로")}${check("invisible", "보이지 않는 문자(제로폭·BOM 등) 지우기")}</fieldset>
  <fieldset class="lb-checks" data-pdf><legend>PDF 복구 옵션</legend>${check("hyphen", "줄 끝 하이픈(-)으로 끊긴 단어 합치기")}${check("krNoSpace", "한글 줄은 띄어쓰기 없이 붙이기 (글자 단위로 끊긴 PDF)", false)}</fieldset>
  </div></details>
</div>
<label for="lb-out" class="lb-lab">정리한 글</label>
<textarea id="lb-out" class="cc-text lb-text lb-out" rows="8" readonly placeholder="정리한 글이 여기에 나와요."></textarea>
<div class="tk-acts"><button type="button" class="btn ghost" data-copy>결과 복사</button><button type="button" class="btn ghost" data-swap>결과를 입력 칸으로</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-clear>글 지우기</button></div>
<div class="table-wrap"><table class="dd-table lb-stat" aria-live="polite"><thead><tr><th scope="col">정리 전후</th><th scope="col">전</th><th scope="col">후</th><th scope="col">차이</th></tr></thead><tbody>${[["all", "글자(공백 포함)"], ["noSpace", "글자(공백 제외)"], ["lines", "줄"], ["invisible", "보이지 않는 문자"]].map(([k, n]) => `<tr data-st="${k}"><th scope="row">${n}</th><td>0</td><td>0</td><td>0</td></tr>`).join("")}</tbody></table></div>
<p class="hint" data-empty>글을 붙여 넣으면 바로 정리돼요. 「예시 넣기」로 PDF에서 복사한 글이 어떻게 바뀌는지 먼저 볼 수 있어요.</p>
<p class="safe">입력한 글은 서버로 전송하지 않고, 저장하지도 않습니다. 지금 쓰는 브라우저 안에서만 정리해요.</p>
</div>`, {
    scripts: ["text-clean.js", "t-linebreak.js"], fileTool: false,
    after: `<h2 class="dd-h">정리 전후 대조 (${LB_CASES.length}가지 예시)</h2>
<p class="hint">↵는 줄바꿈, ·는 줄 끝 공백, 회색 칸은 눈에 보이지 않는 문자(NBSP·전각 공백·제로폭·BOM·탭)를 표시한 거예요. 사이트를 만들 때마다 아래 예시를 다시 정리해 결과가 같은지 자동으로 확인해요.</p>
<div class="lb-cases">${LB_CASES.map((c, i) => `<section class="lb-case"><h3>${i + 1}. ${esc(c.name)} <small>${esc(OPT_NAME[c.o.join])}${c.o.blank === "none" ? " · 빈 줄 모두 지우기" : ""}${c.o.krNoSpace ? " · 한글 띄어쓰기 없이" : ""}</small></h3><p class="hint">${esc(c.note)}</p><div class="lb-ba"><div><b>전</b><pre>${vis(c.a)}</pre></div><div><b>후</b><pre>${vis(c.b)}</pre></div></div></section>`).join("")}</div>`,
  });
}


// P2-57 읽기 시간 계산기(가독성·원고지): 계산식은 src/assets/read-calc.js 한 벌(화면 t-readtime.js와 아래 대조가 같은 파일을 vm으로 씀)
// 흐름: 글 붙여 넣기 → 읽기·발표 시간·원고지(큰 숫자) → 글자·문장·문단·평균 문장 길이 → 원고지 3방식 → 긴 문장 → 빈출 키워드 → 복사 → 다음 툴
// 빌드 때 손계산 8건(한글·영문·혼합 시간, 원고지 칸 채우기, 문장 나누기, 긴 문장 기준, 조사 떼기)과 대조하고 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "read-calc.js"), "utf8"), ctx);
  const RC = ctx.READCALC, D = RC.DEFAULTS;
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  const chk = (name, got, want) => { if (!(got === want || (typeof got === "number" && typeof want === "number" && near(got, want)))) throw new Error(`P2-57 읽기 시간 「${name}」 계산 불일치: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); };
  // 손계산 1: 「안녕하세요. 반갑습니다.」 공백 포함 13자, 공백 제외 12자, 한글 10자, 문장 2개(평균 6자). 읽기 10 ÷ 500 = 0.02분 = 1.2초 → 1초, 발표 10 ÷ 300분 = 2초
  const r1 = RC.analyze("안녕하세요. 반갑습니다.");
  chk("1 공백 포함", r1.chars, 13); chk("1 공백 제외", r1.noSpace, 12); chk("1 한글", r1.ko, 10); chk("1 문장", r1.sentences, 2); chk("1 평균", r1.avgSentence, 6); chk("1 읽기", r1.readMin, 0.02); chk("1 읽기 표시", RC.fmtTime(r1.readMin), "1초"); chk("1 발표 표시", RC.fmtTime(r1.speakMin), "2초"); chk("1 원고지 A", r1.ms.withSpace, 0.065);
  // 손계산 2: 한글 1,000자(띄어쓰기 없음) → 읽기 1,000 ÷ 500 = 2분, 발표 1,000 ÷ 300 = 3.33분 = 3분 20초, 원고지 A 5매, C ⌈1,001 ÷ 20⌉ = 51줄 = 5.1매
  const r2 = RC.analyze("가".repeat(1000));
  chk("2 읽기", RC.fmtTime(r2.readMin), "2분"); chk("2 발표", RC.fmtTime(r2.speakMin), "3분 20초"); chk("2 원고지 A", r2.ms.withSpace, 5); chk("2 원고지 C 줄", r2.ms.gridLines, 51); chk("2 원고지 C", r2.ms.grid, 5.1);
  // 손계산 3: 영어 238단어 → 읽기 238 ÷ 238 = 1분, 발표 238 ÷ 183 = 1.3005분 = 78초 = 1분 18초
  const r3 = RC.analyze(Array(238).fill("word").join(" "));
  chk("3 단어", r3.words, 238); chk("3 읽기", RC.fmtTime(r3.readMin), "1분"); chk("3 발표", RC.fmtTime(r3.speakMin), "1분 18초");
  // 손계산 4: 한글 500자 + 영어 238단어 → 읽기 500 ÷ 500 + 238 ÷ 238 = 2분
  const r4 = RC.analyze("나".repeat(500) + " " + Array(238).fill("text").join(" "));
  chk("4 혼합 읽기", r4.readMin, 2);
  // 손계산 5: 원고지 칸 채우기 — 문단 19자·20자·45자 → 들여쓰기 1칸 더해 ⌈20/20⌉ + ⌈21/20⌉ + ⌈46/20⌉ = 1 + 2 + 3 = 6줄 = 0.6매. 문단(빈 줄 기준) 2개, 문장 3개
  const r5 = RC.analyze("가".repeat(19) + "\n\n" + "나".repeat(20) + "\n" + "다".repeat(45));
  chk("5 원고지 C 줄", r5.ms.gridLines, 6); chk("5 원고지 C", r5.ms.grid, 0.6); chk("5 원고지 B", r5.ms.noSpace, 84 / 200); chk("5 문단", r5.paragraphs, 2); chk("5 문장", r5.sentences, 3);
  // 손계산 6: 문장 나누기 — 3.14처럼 공백 없는 마침표는 나누지 않고, 닫는 따옴표 뒤에서 나눔 → 5문장, 숫자 1개는 단어로 셈
  const r6 = RC.analyze('원주율은 3.14입니다. 정말요? 네! "그렇군요." 다음 문장');
  chk("6 문장", r6.sentences, 5); chk("6 단어(숫자)", r6.words, 1);
  // 손계산 7: 긴 문장 기준 60자 — 59자 문장은 아니고 60자 문장은 긴 문장
  const r7 = RC.analyze("가".repeat(58) + ". " + "나".repeat(59) + ".");
  chk("7 긴 문장 수", r7.long.length, 1); chk("7 긴 문장 길이", r7.long[0].len, 60); chk("7 최대", r7.maxSentence, 60);
  // 손계산 8: 조사 떼기 — 회사가·회사는·회사를 → 회사 3번, 고양이·고양이가 → 고양이 2번(「고양」으로 자르지 않음), 사이·사이가 → 사이 2번, Data·data → data 2번, 서술어 「있습니다」는 뺌
  const r8 = RC.analyze("회사가 좋다. 회사는 크다. 회사를 다닌다. 고양이 고양이가 사이 사이가 기도 데이터 데이터를 Data data 있습니다 있습니다");
  const kw8 = Object.fromEntries(r8.keywords);
  chk("8 회사", kw8["회사"], 3); chk("8 고양이", kw8["고양이"], 2); chk("8 고양 없음", kw8["고양"], undefined); chk("8 사이", kw8["사이"], 2); chk("8 데이터", kw8["데이터"], 2); chk("8 data", kw8["data"], 2); chk("8 서술어 뺌", kw8["있습니다"], undefined); chk("8 개수", r8.keywords.length, 5);
  const RT_EX = [
    ["한글 짧은 글", "「안녕하세요. 반갑습니다.」 (한글 10자, 문장 2개)", "읽기 10 ÷ 500 = 0.02분, 발표 10 ÷ 300 = 0.033분", `읽기 ${RC.fmtTime(r1.readMin)} · 발표 ${RC.fmtTime(r1.speakMin)} · 평균 문장 ${r1.avgSentence}자`],
    ["한글 1,000자", "띄어쓰기 없는 한글 1,000자", "읽기 1,000 ÷ 500, 발표 1,000 ÷ 300", `읽기 ${RC.fmtTime(r2.readMin)} · 발표 ${RC.fmtTime(r2.speakMin)} · 원고지 ${r2.ms.withSpace}매(단순) / ${r2.ms.grid}매(칸 채우기)`],
    ["영어 238단어", "영어 단어 238개", "읽기 238 ÷ 238, 발표 238 ÷ 183", `읽기 ${RC.fmtTime(r3.readMin)} · 발표 ${RC.fmtTime(r3.speakMin)}`],
    ["한글 + 영어", "한글 500자 + 영어 238단어", "500 ÷ 500 + 238 ÷ 238", `읽기 ${RC.fmtTime(r4.readMin)}`],
    ["원고지 칸 채우기", "문단 3개(19자·20자·45자)", "⌈20/20⌉ + ⌈21/20⌉ + ⌈46/20⌉ = 6줄", `${r5.ms.gridLines}줄 = ${r5.ms.grid}매 (단순 계산은 ${r5.ms.withSpace}매)`],
    ["문장 나누기", "원주율은 3.14입니다. 정말요? 네! \"그렇군요.\" 다음 문장", "3.14의 마침표는 문장 끝이 아님", `문장 ${r6.sentences}개`],
    ["긴 문장 기준", "59자 문장 + 60자 문장", "60자 이상이면 긴 문장", `긴 문장 ${r7.long.length}개 (${r7.long[0].len}자)`],
    ["조사 떼기", "회사가 회사는 회사를 고양이 고양이가 …", "을·를은 떼고, 은·는·이·가는 같은 말이 다른 꼴로도 나올 때만 뗌", r8.keywords.map(([w, n]) => `${w} ${n}번`).join(" · ")],
  ];
  const numIn = (name, label, v, unit) => `<label><span>${label}</span><span class="rdt-num"><input name="${name}" type="number" inputmode="numeric" min="1" max="5000" value="${v}"> ${unit}</span></label>`;
  utilPage(utilById.readtime, `<div class="rdt">
<label for="rdt-in" class="lb-lab">읽기 시간을 잴 글 <small class="hint">블로그 글, 발표 원고, 리포트를 붙여 넣으세요</small></label>
<textarea id="rdt-in" class="cc-text" rows="9" placeholder="여기에 글을 붙여 넣거나 입력하세요. 입력한 글은 저장하지 않아요." autocomplete="off" spellcheck="false"></textarea>
<dl class="cc-stats rdt-stats" aria-live="polite">
  <div class="main"><dt>읽기 시간</dt><dd><b data-out="read">0초</b></dd></div>
  <div class="main"><dt>발표(말하기) 시간</dt><dd><b data-out="speak">0초</b></dd></div>
  <div class="main"><dt>200자 원고지</dt><dd><b data-out="ms">0매</b></dd></div>
  <div><dt>공백 포함</dt><dd><b data-out="chars">0</b>자</dd></div>
  <div><dt>공백 제외</dt><dd><b data-out="noSpace">0</b>자</dd></div>
  <div><dt>한글·한자 글자</dt><dd><b data-out="ko">0</b>자</dd></div>
  <div><dt>영문 단어·숫자</dt><dd><b data-out="words">0</b>개</dd></div>
  <div><dt>문장</dt><dd><b data-out="sentences">0</b>개</dd></div>
  <div><dt>문단</dt><dd><b data-out="paragraphs">0</b>개</dd></div>
  <div><dt>평균 문장 길이</dt><dd><b data-out="avg">0자</b></dd></div>
  <div><dt>긴 문장</dt><dd><b data-out="longN">0개</b></dd></div>
</dl>
<div class="tk-acts"><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button><button type="button" class="btn ghost" data-example>예시 넣기</button><button type="button" class="btn ghost" data-clear>글 지우기</button></div>
<details class="lb-more rdt-base"><summary>기준값 바꾸기 <small>분당 읽기 한글 ${D.koRead}자·영어 ${D.enRead}단어, 발표 한글 ${D.koSpeak}자·영어 ${D.enSpeak}단어</small></summary><div class="lb-more-in">
  <div class="rdt-nums">${numIn("koRead", "읽기 · 한글", D.koRead, "자/분")}${numIn("enRead", "읽기 · 영어", D.enRead, "단어/분")}${numIn("koSpeak", "발표 · 한글", D.koSpeak, "자/분")}${numIn("enSpeak", "발표 · 영어", D.enSpeak, "단어/분")}</div>
  <div class="lb-presets" role="group" aria-label="발표 속도 빠르게 고르기"><button type="button" class="chip" data-speed="250,150">발표 천천히</button><button type="button" class="chip" data-speed="${D.koSpeak},${D.enSpeak}">발표 보통</button><button type="button" class="chip" data-speed="350,210">발표 빠르게</button><button type="button" class="chip" data-reset>처음 값으로</button></div>
  <p class="hint">한글은 한글·한자 글자(음절) 수, 영어는 단어 수(숫자 포함)로 나눠 더해요. 기준값의 출처와 가정은 아래 「기준값과 출처」에 적어 두었어요. 1분 동안 소리 내어 읽은 글자 수를 넣으면 내 속도로 계산돼요.</p>
</div></details>
<h2 class="rdt-h">200자 원고지 매수</h2>
<div class="table-wrap"><table class="dd-table rdt-ms"><thead><tr><th scope="col">방식</th><th scope="col">매수</th><th scope="col">가정</th></tr></thead><tbody>
  <tr><th scope="row">공백 포함 ÷ 200</th><td data-out="msA">0매</td><td>띄어쓰기도 1칸, 줄바꿈은 세지 않음. 흔히 쓰는 단순 계산</td></tr>
  <tr><th scope="row">공백 제외 ÷ 200</th><td data-out="msB">0매</td><td>띄어쓰기·줄바꿈을 빼고 글자만</td></tr>
  <tr><th scope="row">칸 채우기 (근사)</th><td data-out="msC">0매</td><td>20칸 × 10줄. 줄(문단)마다 첫 칸 들여쓰기, 문단이 끝나면 남은 칸은 비움. 문장부호·영문·숫자도 1칸</td></tr>
</tbody></table></div>
<h2 class="rdt-h">긴 문장 (<span data-long-n>${D.longLen}</span>자 이상)</h2>
<label class="rdt-inline">긴 문장 기준 <input name="longLen" type="number" inputmode="numeric" min="20" max="300" value="${D.longLen}"> 자 이상</label>
<ol class="rdt-long"></ol>
<h2 class="rdt-h">자주 나온 낱말</h2>
<label class="rdt-inline">보여 줄 개수 <select name="topN"><option value="5">5개</option><option value="10" selected>10개</option><option value="20">20개</option></select></label>
<ol class="rdt-kw"></ol>
<p class="hint">두 번 이상 나온 낱말만 보여 줘요. 을·를·에서·으로 같은 조사는 떼고, 은·는·이·가·도·의처럼 낱말 끝 글자나 꾸미는 말(작은·걸리는)과 헷갈리는 조사는 같은 말이 글 안에 다른 꼴로도 나올 때만 떼요(「고양이」를 「고양」으로 자르지 않게). 「그리고·것·수」 같은 흔한 말과 「합니다·했어요」 같은 서술어는 뺐어요.</p>
<p class="hint">글자 수와 바이트를 더 자세히 보려면 <a href="${u(utilById.charcount.path)}">글자수 세기</a>, 붙여 넣은 글의 줄바꿈·공백이 지저분하면 <a href="${u(utilById.linebreak.path)}">줄바꿈 제거 · 공백 정리</a>를 먼저 써 보세요.</p>
<p class="safe">입력한 글은 서버로 전송하지 않고, 저장하지도 않습니다.</p>
</div>`, {
    scripts: ["read-calc.js", "t-readtime.js"], fileTool: false,
    after: `<section class="prose pay-src" aria-labelledby="rdt-src-h"><h2 id="rdt-src-h">기준값과 출처</h2>
<ul>
<li><b>영어 읽기 ${D.enRead}단어/분, 소리 내어 읽기 ${D.enSpeak}단어/분</b> — Brysbaert, M. (2019). How many words do we read per minute? A review and meta-analysis of reading rate. <i>Journal of Memory and Language</i>, 109, 104047. 성인 190개 연구(18,573명)를 묶은 메타분석으로, 논픽션 묵독 238단어/분, 소설 260단어/분, 소리 내어 읽기 183단어/분이에요. <a href="https://doi.org/10.1016/j.jml.2019.104047" target="_blank" rel="noopener">논문 보기<span class="sr"> (새 창, 외부 사이트)</span></a></li>
<li><b>한글 읽기 ${D.koRead}자/분, 발표 ${D.koSpeak}자/분 (가정)</b> — 한국어 읽기·말하기 속도는 널리 인정된 공식 기준값을 찾지 못해, 흔히 쓰는 어림값을 기본으로 두었어요. 글의 난이도와 사람에 따라 크게 달라지니 「기준값 바꾸기」에서 직접 1분 동안 읽은 글자 수로 바꿔 쓰세요.</li>
<li><b>200자 원고지</b> — 한 장에 20칸 × 10줄. 실제 원고지 쓰기에서는 영문 소문자·아라비아 숫자를 한 칸에 두 자씩 쓰고 줄 끝 문장부호를 마지막 칸에 함께 쓰는 규칙이 있지만, 이 계산기는 모든 글자를 1칸으로 세는 근사예요. 제출처가 정한 계산 방식이 있으면 그 방식을 따르세요.</li>
</ul></section>
<h2 class="dd-h">계산 예시 (손계산과 대조)</h2>
<div class="table-wrap"><table class="dd-table rdt-ex"><thead><tr><th scope="col">경우</th><th scope="col">입력</th><th scope="col">계산</th><th scope="col">결과</th></tr></thead><tbody>${RT_EX.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">사이트를 만들 때마다 위 ${RT_EX.length}가지 예시를 다시 계산해 손계산과 같은지 자동으로 확인해요.</p>`,
  });
}

// P2-57·P2-68 이모지 · 특수문자 복사: 데이터·검색·일괄 삽입은 src/assets/emoji-data.js(처음 받음) + emoji-more.js(탭을 열거나 찾을 때 늦게 받음) 두 벌(화면 t-emoji.js와 아래 검사가 같은 파일을 vm으로 씀)
// 흐름: 검색 또는 탭(자주 찾는 → 상황별 → 특수문자·텍스트 이모티콘·프리셋 → 유니코드 분류) → 누르면 복사 + 뜻 칸(모음 칸에도 담김, 최근 사용은 이 기기 localStorage) → 일괄 삽입 → 다음 툴
// 빌드 때 ① RGI 표시 분류의 모든 문자가 유니코드 RGI 이모지인지 ② 한 글자(조합·프리셋 분류 제외)·배정된 코드포인트·사설 영역 아님·분류 안 중복 없음 ③ 깃허브 코드 형식
// ④ 일괄 삽입 사례 ⑤ 한국어 검색어 40개가 기대 문자를 앞 12개 안에 보여 주는지 ⑥ 뜻 풀이 100개 이상·모두 목록에 있는 문자인지 확인하고 다르면 빌드를 멈춤
{
  const ctx = {};
  vm.createContext(ctx);
  const EMJ_FILE = path.join(ROOT, "src", "assets", "emoji-data.js");
  const EMJ_MORE = path.join(ROOT, "src", "assets", "emoji-more.js");
  vm.runInContext(fs.readFileSync(EMJ_FILE, "utf8"), ctx);
  vm.runInContext(fs.readFileSync(EMJ_MORE, "utf8"), ctx);
  const ED = ctx.EMOJIDATA;
  if (!ED.MORE.loaded) throw new Error("P2-68 emoji-more.js가 붙지 않음");
  const cats = ED.items();
  const tabsAll = ED.tabs();
  const gseg = new Intl.Segmenter("ko", { granularity: "grapheme" });
  let rgi = null;
  try { rgi = new RegExp("^\\p{RGI_Emoji}$", "v"); } catch (e) { rgi = /^(?:\p{Extended_Pictographic}|[#*0-9]️⃣)/u; } // Node 20 미만이면 느슨한 검사
  let total = 0;
  const allChars = new Set();
  for (const c of cats) {
    const seen = new Set();
    for (const it of c.list) {
      total++;
      allChars.add(it.c.replace(/️/g, ""));
      const tag = `P2-68 이모지 데이터 「${c.name}」 ${it.c} (${[...it.c].slice(0, 6).map((x) => "U+" + x.codePointAt(0).toString(16).toUpperCase()).join(" ")})`;
      if (!c.multi && [...gseg.segment(it.c)].length !== 1) throw new Error(`${tag}: 한 글자가 아님`);
      if (!/^[\p{Assigned}\n]+$/u.test(it.c) || /\p{Co}/u.test(it.c)) throw new Error(`${tag}: 유니코드 표준 문자가 아님`);
      if (c.emoji && !rgi.test(it.c)) throw new Error(`${tag}: RGI 이모지가 아님`);
      if (c.gh && !/^:[a-z0-9_+\-]+:$/.test(it.code || "")) throw new Error(`${tag}: 깃허브 코드 형식이 아님`);
      if (seen.has(it.c)) throw new Error(`${tag}: 같은 분류 안 중복`);
      if (!it.n) throw new Error(`${tag}: 한글 이름 없음`);
      seen.add(it.c);
    }
  }
  const emjBytes = fs.statSync(EMJ_FILE).size, moreBytes = fs.statSync(EMJ_MORE).size;
  const chk = (name, got, want) => { if (got !== want) throw new Error(`P2-57 일괄 삽입 「${name}」 불일치: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); };
  const K = (d) => d + String.fromCodePoint(0xfe0f, 0x20e3);
  const EM_CASES = [
    ["줄 앞 기호", "사과\n바나나\n포도", { front: "✅" }, "✅ 사과\n✅ 바나나\n✅ 포도"],
    ["번호 이모지 (빈 줄 건너뛰기)", "기상\n\n운동\n독서", { num: "keycap" }, `${K(1)} 기상\n\n${K(2)} 운동\n${K(3)} 독서`],
    ["10 넘는 번호 이모지", Array.from({ length: 12 }, (_, i) => `항목${i + 1}`).join("\n"), { num: "keycap" }, Array.from({ length: 12 }, (_, i) => `${i + 1 === 10 ? "🔟" : String(i + 1).split("").map(K).join("")} 항목${i + 1}`).join("\n")],
    ["원문자 번호 + 앞뒤 기호", "  첫째\n  둘째", { num: "circle", front: "▶", back: "✨" }, "  ① ▶ 첫째 ✨\n  ② ▶ 둘째 ✨"],
    ["시작 번호·띄어쓰기 없이", "가\n나", { num: "dot", start: 5, space: false }, "5.가\n6.나"],
    ["가나다 번호 범위 넘음", Array.from({ length: 15 }, () => "x").join("\n"), { num: "ganada" }, [..."가나다라마바사아자차카타파하"].map((g) => `${g}. x`).join("\n") + "\n15. x"],
  ];
  for (const [name, a, o, want] of EM_CASES) chk(name, ED.decorate(a, o), want);
  chk("원문자 21", ED.number("circle", 21), String.fromCodePoint(0x3251)); chk("원문자 50", ED.number("circle", 50), String.fromCodePoint(0x32bf)); chk("검은 원문자 11", ED.number("black", 11), String.fromCodePoint(0x24eb));
  chk("검색 하트 첫 결과", ED.search("하트")[0].c, "❤️"); chk("검색 체크", ED.search("체크").some((x) => x.c === "✅"), true); chk("검색 없음", ED.search("없는검색어").length, 0);
  // P2-68 검색 시험: 대표님 키워드(01.운영진/기획안/2026-11-15_이모지_검색키워드.md) 원문 그대로 넣어 기대 문자가 앞 12개 안에 나오는지
  const EMJ_SEARCH = [["웃는 얼굴 이모지 복사", "😀"], ["우는 이모지 모음", "😭"], ["하트 이모지 종류", "❤️"], ["불 이모지 의미", "🔥"], ["웃겨서 죽는 이모지 텍스트", "😂"], ["박수 이모지 단축키", "👏"], ["엄지 척 이모지 복사", "👍"], ["생각하는 사람 이모지", "🤔"], ["화난 표정 이모티콘", "😡"], ["반짝이 이모지 특수문자", "✨"], ["눈물 흘리는 이모지", "😢"], ["윙크하는 이모티콘", "😉"], ["주식 상승 차트 이모지", "📈"], ["돈 이모지 복사", "💰"], ["로켓 이모지 의미", "🚀"], ["급등", "🚀"], ["전구 아이디어 이모지", "💡"], ["체크리스트 체크 이모지", "📋"], ["압정 핀 이모지", "📌"], ["과녁 목표 이모지", "🎯"], ["노트북 컴퓨터 이모지", "💻"], ["막대 그래프 특수문자", "📊"], ["공지 확성기 이모지", "📢"], ["신용카드 이모지", "💳"], ["트로피 1위 이모티콘", "🏆"], ["별표 특수문자 복사", "★"], ["하트 기호 종류별 복사", "♥"], ["화살표 특수문자 모음", "→"], ["괄호 특수문자 종류", "「"], ["동그라미 숫자 특수문자", "①"], ["로마 숫자 특수문자", "Ⅰ"], ["십자가 특수문자", "✝"], ["꽃 모양 특수문자", "✿"], ["깃발 기호 이모지", "🚩"], ["오 마이 갓", "щ(ʘ╻ʘ)щ"], ["공모주 주식 일정 이모지", "🗓️"], ["rocket", ":rocket:"], ["체크", "✅"], ["핀", "📌"], ["돈", "💰"]];
  for (const [qq, want] of EMJ_SEARCH) { const r = ED.search(qq); const pos = r.findIndex((x) => x.c === want || x.code === want); if (pos < 0 || pos >= 12) throw new Error(`P2-68 이모지 검색 「${qq}」: ${want}가 앞 12개에 없음(${pos})`); }
  const MEANS = Object.entries(ED.MORE.mean);
  if (MEANS.length < 100) throw new Error(`P2-68 이모지 뜻 풀이 ${MEANS.length}개(<100)`);
  for (const [c] of MEANS) if (!allChars.has(c)) throw new Error(`P2-68 이모지 뜻 풀이 ${c}: 목록에 없는 문자`);
  const mainTabs = tabsAll.filter((t) => t.row === "main"), uniTabs = tabsAll.filter((t) => t.row === "uni");
  const tabBtn = (t) => `<button type="button" class="chip emj-tab" data-cat="${t.id}" aria-pressed="${t.id === "frequent"}">${esc(t.name)}</button>`;
  const fmtKB = (n) => `${(n / 1024).toFixed(1)}KB`;
  const emjUrl = (id) => `${u(utilById.emoji.path)}?tab=${id}`;
  const meanRows = MEANS.map(([c, v]) => { const [nm, ...rest] = v.split(" — "); const full = cats.flatMap((x) => x.list).find((it) => it.c.replace(/️/g, "") === c); return `<tr><td class="emj-mtc">${esc(full ? full.c : c)}</td><th scope="row">${esc(nm)}</th><td>${esc(rest.join(" — "))}</td></tr>`; }).join("");
  utilPage(utilById.emoji, `<div class="emj">
<label for="emj-q" class="lb-lab">이모지·특수문자 찾기 <small class="hint">한글로 찾아 보세요: 웃는, 하트, 돈, 로켓, 체크</small></label>
<input id="emj-q" type="search" class="emj-q" placeholder="예: 웃는, 하트, 급등, 체크, 동그라미 숫자" autocomplete="off">
<div class="emj-tabs-wrap">
<div class="emj-tabs" role="group" aria-label="상황별 분류">${mainTabs.map(tabBtn).join("")}</div>
<div class="emj-tabs emj-uni" role="group" aria-label="유니코드 분류"><span class="emj-tl">유니코드 분류</span>${uniTabs.map(tabBtn).join("")}</div>
</div>
<div class="emj-subs" role="group" aria-label="소분류" hidden></div>
<fieldset class="seg emj-ghmode" hidden><legend>깃허브 탭에서 누르면</legend><label><input type="radio" name="ghmode" value="code" checked><span>:코드: 복사</span></label><label><input type="radio" name="ghmode" value="emoji"><span>이모지만</span></label><label><input type="radio" name="ghmode" value="both"><span>이모지 + \`코드\`</span></label></fieldset>
<div class="emj-inforow"><p class="emj-info hint" aria-live="polite"></p><button type="button" class="chip emj-link" data-tab-link>이 탭 링크 복사</button></div>
<div class="emj-grid"></div>
<p class="emj-mean" aria-live="polite" hidden></p>
<fieldset class="seg emj-pick"><legend>문자를 누르면</legend><label><input type="radio" name="pick" value="copy" checked><span>바로 복사</span></label><label><input type="radio" name="pick" value="front"><span>줄 앞 기호로</span></label><label><input type="radio" name="pick" value="back"><span>줄 뒤 기호로</span></label></fieldset>
<div class="emj-bagrow"><label for="emj-bag" class="sr">모음 칸</label><input id="emj-bag" class="emj-bag" type="text" placeholder="누른 문자가 여기에 차례로 모여요" autocomplete="off"><button type="button" class="btn" data-bag-copy>모음 복사</button><button type="button" class="btn ghost" data-bag-clear>비우기</button></div>
<h2 class="emj-h">일괄 삽입 · 목록 꾸미기</h2>
<p class="hint">글을 넣으면 줄마다 앞이나 뒤에 기호를 붙이고, 1️⃣ 2️⃣ 3️⃣ 같은 번호를 자동으로 매겨요. 공지사항 목록을 정리할 때 쓰기 좋아요.</p>
<label for="emj-src" class="sr">꾸밀 글</label>
<textarea id="emj-src" class="cc-text emj-text" rows="6" placeholder="한 줄에 하나씩 적어 주세요.&#10;예: 아침 7시 기상&#10;물 한 잔 마시기" autocomplete="off" spellcheck="false"></textarea>
<div class="emj-deco">
  <label><span>줄 앞에 붙일 기호</span><input id="emj-front" type="text" value="✅" autocomplete="off"></label>
  <label><span>줄 뒤에 붙일 기호 <small class="hint">(선택)</small></span><input id="emj-back" type="text" autocomplete="off"></label>
  <label><span>번호 매기기</span><select name="num"><option value="">번호 없음</option>${Object.entries(ED.NUMS).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("")}</select></label>
  <label><span>시작 번호</span><input name="start" type="number" inputmode="numeric" min="0" max="999" value="1"></label>
</div>
<div class="lb-presets" role="group" aria-label="줄 앞 기호 빠르게 고르기">${["✅", "✔️", "▶", "•", "★", "👉", "💡", "📌", "🔹", "➤", "※", "❤️"].map((x) => `<button type="button" class="chip emj-fq" data-front="${x}">${x}</button>`).join("")}<button type="button" class="chip" data-front="">기호 없음</button></div>
<div class="lb-checks"><label class="check"><input type="checkbox" name="skipBlank" checked> 빈 줄은 건너뛰기</label><label class="check"><input type="checkbox" name="space" checked> 기호와 글 사이 띄어쓰기</label></div>
<label for="emj-out" class="lb-lab">꾸민 결과</label>
<textarea id="emj-out" class="cc-text emj-text lb-out" rows="6" readonly></textarea>
<div class="tk-acts"><button type="button" class="btn ghost" data-deco-copy>결과 복사</button><button type="button" class="btn ghost" data-deco-example>예시 넣기</button><button type="button" class="btn ghost" data-deco-clear>글 지우기</button><button type="button" class="btn ghost" data-recent-clear>최근 사용 지우기</button></div>
<p class="safe">입력한 글은 서버로 보내지 않고 저장하지 않아요. 최근 사용한 문자 ${30}개만 이 기기의 브라우저에 저장돼요.</p>
<p class="hint">이모지·특수문자·텍스트 이모티콘 ${total.toLocaleString("ko-KR")}개 · 유니코드 표준 문자만 씀(이미지 없음) · 처음 받는 데이터 ${fmtKB(emjBytes)}, 탭을 열면 ${fmtKB(moreBytes)} 더 받음. 같은 이모지도 기기와 앱마다 모양이 조금 달라 보일 수 있어요.</p>
</div>`, {
    scripts: ["emoji-data.js", "t-emoji.js"], fileTool: false,
    after: `<h2 class="dd-h">탭 바로가기</h2>
<p class="emj-jump">${mainTabs.filter((t) => t.id !== "recent").map((t) => `<a href="${t.id === "frequent" ? u(utilById.emoji.path) : emjUrl(t.id)}">${esc(t.name)}</a>`).join(" · ")}</p>
<p class="hint">주소 끝에 <code>?tab=stock</code>(주식·재테크)이나 <code>?tab=special&amp;sub=circle</code>(동그라미 숫자)처럼 붙이면 그 탭이 바로 열려요. 탭을 고른 뒤 「이 탭 링크 복사」를 눌러 공유할 수도 있어요.</p>
<h2 class="dd-h">자주 쓰는 이모지 뜻 ${MEANS.length}개</h2>
<p>이모지를 누르면 아래 뜻이 도구 안 작은 칸에도 떠요. 뜻은 한국 온라인에서 흔히 쓰는 쓰임을 정리한 것이라 사람·상황에 따라 다르게 읽힐 수 있어요.</p>
<details class="emj-md"><summary>이모지 뜻 ${MEANS.length}개 펼쳐 보기</summary>
<div class="table-wrap"><table class="dd-table emj-mt"><thead><tr><th scope="col">이모지</th><th scope="col">이름</th><th scope="col">뜻·쓰임</th></tr></thead><tbody>${meanRows}</tbody></table></div>
</details>
<h2 class="dd-h">일괄 삽입 예시 (자동 확인)</h2>
<div class="table-wrap"><table class="dd-table emj-ex"><thead><tr><th scope="col">경우</th><th scope="col">넣은 글</th><th scope="col">결과</th></tr></thead><tbody>${EM_CASES.slice(0, 5).map(([name, a, , want]) => `<tr><th scope="row">${esc(name)}</th><td><pre>${esc(a.split("\n").slice(0, 4).join("\n"))}${a.split("\n").length > 4 ? "\n…" : ""}</pre></td><td><pre>${esc(want.split("\n").slice(0, 4).join("\n"))}${want.split("\n").length > 4 ? "\n…" : ""}</pre></td></tr>`).join("")}</tbody></table></div>
<p class="hint">사이트를 만들 때마다 위 예시와 모든 문자(${total.toLocaleString("ko-KR")}개)가 유니코드 표준 문자인지, 이모지 분류는 유니코드 RGI 이모지 목록에 있는지, 한국어 검색어 ${EMJ_SEARCH.length}개가 맞는 이모지를 찾는지 자동으로 확인해요.</p>`,
  });
  console.log(`✔ P2-68 이모지 데이터: ${total}개 (탭 ${tabsAll.length}개, 분류 ${cats.length}개, 뜻 ${MEANS.length}개, 검색 시험 ${EMJ_SEARCH.length}건), emoji-data.js ${emjBytes.toLocaleString("en-US")}바이트 + emoji-more.js ${moreBytes.toLocaleString("en-US")}바이트(늦게 받음)`);
}
// P2-68 인스타 폰트 변환기: 변환식은 src/assets/insta-font.js 한 벌(화면 t-instafont.js와 아래 검사가 같은 파일을 vm으로 씀)
// 빌드 때 ① 모양마다 A–Z·a–z·0–9 변환 결과가 배정된 유니코드 문자인지(사설 영역 아님) ② 표의 빈자리(ℎ ℬ ℂ 등) 사례 ③ 한글은 그대로인지 ④ 결합 문자·꾸밈 사례를 확인
{
  const ctx = {};
  vm.createContext(ctx);
  const IF_FILE = path.join(ROOT, "src", "assets", "insta-font.js");
  vm.runInContext(fs.readFileSync(IF_FILE, "utf8"), ctx);
  const IF = ctx.INSTAFONT;
  const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (const st of IF.STYLES) {
    const o = IF.convert(st.id, ABC);
    if (!/^\p{Assigned}+$/u.test(o) || /\p{Co}/u.test(o)) throw new Error(`P2-68 인스타 폰트 「${st.name}」: 배정되지 않은 문자`);
    if (!st.comb && [...o].length !== ABC.length) throw new Error(`P2-68 인스타 폰트 「${st.name}」: 글자 수가 달라짐`);
    if (IF.convert(st.id, "") !== "") throw new Error(`P2-68 인스타 폰트 「${st.name}」: 빈 글`);
    if (!st.comb && IF.convert(st.id, "가나 다") !== "가나 다") throw new Error(`P2-68 인스타 폰트 「${st.name}」: 한글이 바뀜`);
  }
  const IF_CASES = [
    ["bold", "Bold 1", "𝐁𝐨𝐥𝐝 𝟏"], ["italic", "Italic h", "𝐼𝑡𝑎𝑙𝑖𝑐 ℎ"], ["script", "BEFHILMR ego", "ℬℰℱℋℐℒℳℛ ℯℊℴ"], ["script", "Script", "𝒮𝒸𝓇𝒾𝓅𝓉"], ["fraktur", "CHIRZ", "ℭℌℑℜℨ"],
    ["double", "CHNPQRZ 2", "ℂℍℕℙℚℝℤ 𝟚"], ["mono", "mono 7", "𝚖𝚘𝚗𝚘 𝟽"], ["circle", "Circle 0 1 9", "Ⓒⓘⓡⓒⓛⓔ ⓪ ① ⑨"], ["circleblack", "ab0", "🅐🅑⓿"], ["square", "Ok", "🄾🄺"],
    ["full", "Hi 5", "Ｈｉ ５"], ["smallcaps", "Hello", "ʜᴇʟʟᴏ"], ["paren", "Ab1", "⒜⒝⑴"], ["strike", "가 b", "가̶ b̶"], ["under", "ab", "a̲b̲"],
  ];
  for (const [id, a, want] of IF_CASES) { const got = IF.convert(id, a); if (got !== want) throw new Error(`P2-68 인스타 폰트 「${id}」 ${a}: ${got} ≠ ${want}`); }
  if (IF.wrap("kbracket", " 오늘 ") !== "『 오늘 』" || IF.between("hearts", "사랑 해") !== "사♡랑 해" || IF.between("spaced", "ab c") !== "a b   c") throw new Error("P2-68 인스타 폰트 꾸밈 불일치");
  const ifBytes = fs.statSync(IF_FILE).size;
  const fmtKB = (n) => `${(n / 1024).toFixed(1)}KB`;
  utilPage(utilById.instafont, `<div class="if">
<label for="if-src" class="lb-lab">바꿀 글 <small class="hint">영문·숫자가 바뀌어요</small></label>
<textarea id="if-src" class="cc-text if-src" rows="3" placeholder="예: Good Vibes Only (비워 두면 Penguin Tools 2026으로 보여 줘요)" autocomplete="off" spellcheck="false"></textarea>
<div class="tk-acts"><button type="button" class="btn ghost" data-if-example>예시 넣기</button><button type="button" class="btn ghost" data-if-clear>지우기</button></div>
<p class="if-note hint" hidden>한글은 유니코드에 이런 모양의 글자가 따로 없어서 그대로 남아요. 취소선·밑줄과 아래 「한글 꾸미기」는 한글에도 붙어요.</p>
<h2 class="emj-h">글씨 모양 ${IF.STYLES.length}가지 <small class="hint">누르면 복사</small></h2>
<div class="if-list"></div>
<h2 class="emj-h">한글 꾸미기 · 괄호와 기호 <small class="hint">누르면 복사</small></h2>
<div class="if-deco"></div>
<p class="safe">입력한 글은 서버로 보내지 않고 저장하지 않아요.</p>
<p class="hint">유니코드 표준 문자만 써요(Mathematical Alphanumeric Symbols 등) · 변환표 ${fmtKB(ifBytes)}. 휴대폰·앱에 따라 일부 모양이 네모(□)로 보일 수 있어요.</p>
</div>`, {
    scripts: ["insta-font.js", "t-instafont.js"], fileTool: false,
    after: `<h2 class="dd-h">변환 예시 (자동 확인)</h2>
<div class="table-wrap"><table class="dd-table if-ex"><thead><tr><th scope="col">모양</th><th scope="col">넣은 글</th><th scope="col">결과</th></tr></thead><tbody>${IF_CASES.slice(0, 12).map(([id, a, want]) => `<tr><th scope="row">${esc(IF.STYLES.find((x) => x.id === id).name)}</th><td>${esc(a)}</td><td>${esc(want)}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">사이트를 만들 때마다 ${IF.STYLES.length}가지 모양 모두 A–Z·a–z·0–9가 유니코드에 배정된 문자로 바뀌는지, 한글은 그대로인지 자동으로 확인해요. 이모지를 더하려면 <a href="${u(utilById.emoji.path)}">이모지 · 특수문자 복사</a>, 인스타 소개 글자 수는 <a href="${u(utilById.charcount.path)}">글자수 세기</a>에서 보세요.</p>`,
  });
  console.log(`✔ P2-68 인스타 폰트 변환기: 모양 ${IF.STYLES.length}가지, 꾸밈 ${IF.WRAPS.length + IF.BETWEEN.length}가지, 사례 ${IF_CASES.length}건, insta-font.js ${ifBytes.toLocaleString("en-US")}바이트`);
}
// 디데이 계산기
utilPage(utilById.dday, `<form class="dd-form" autocomplete="off">
  <div class="row2">
    <label>기준일 (시작일)<input type="date" name="from" min="1900-01-01" max="2200-12-31"></label>
    <label>목표일<input type="date" name="to" min="1900-01-01" max="2200-12-31"></label>
  </div>
  <label class="check"><input type="checkbox" name="countone"> 시작일을 1일로 세기</label>
  <div class="tk-acts"><button type="button" class="btn ghost" data-today>기준일을 오늘로</button><button type="button" class="btn ghost" data-copy>결과 복사</button></div>
</form>
<div class="dd-result" aria-live="polite"></div>
<h2 class="dd-h">100일·주년 날짜</h2>
<div class="dd-ann"></div>`, { scripts: ["t-text.js"], fileTool: false });

// 만 나이 계산기
utilPage(utilById.age, `<form class="dd-form" autocomplete="off">
  <div class="row2">
    <label>생년월일 (양력)<input type="date" name="birth" min="1900-01-01" max="2200-12-31"></label>
    <label>기준일<input type="date" name="base" min="1900-01-01" max="2200-12-31"></label>
  </div>
  <div class="tk-acts"><button type="button" class="btn ghost" data-today>기준일을 오늘로</button><button type="button" class="btn ghost" data-copy>결과 복사</button></div>
</form>
<div class="dd-result age-result" aria-live="polite"></div>
<p class="hint">2023년 6월 28일부터 법령·계약·공문서의 나이는 특별한 규정이 없으면 <b>만 나이</b>로 세요(행정기본법·민법 개정). 병역·청소년 보호처럼 법에 따로 정한 경우는 연 나이를 써요.</p>`, { scripts: ["t-calc.js"], fileTool: false });

// 평수 계산기
{
  const R = 400 / 121;
  const COMMON = [33, 49, 59, 74, 84, 99, 114, 135];
  utilPage(utilById.pyeong, `<form class="dd-form py-form" autocomplete="off">
  <div class="row2">
    <label>제곱미터 (㎡)<input type="number" name="m2" min="0" step="any" inputmode="decimal" placeholder="예: 84"></label>
    <label>평<input type="number" name="py" min="0" step="any" inputmode="decimal" placeholder="예: 25.4"></label>
  </div>
  <div class="tk-quick"><span class="hint">자주 찾는 면적</span><div class="tk-chips">${COMMON.map((m) => `<button type="button" class="chip" data-m2="${m}">${m}㎡</button>`).join("")}</div></div>
  <div class="tk-acts"><button type="button" class="btn ghost" data-copy>결과 복사</button></div>
</form>
<div class="dd-result py-result" aria-live="polite"></div>
<h2 class="dd-h">자주 찾는 면적 표</h2>
<div class="table-wrap"><table class="dd-table"><thead><tr><th scope="col">㎡</th><th scope="col">평</th><th scope="col">흔히 부르는 말(전용면적 기준)</th></tr></thead><tbody>${COMMON.map((m) => `<tr><th scope="row">${m}㎡</th><td>${(m / R).toFixed(2)}평</td><td>${{ 59: "「국민 평형」 아래 소형(공급 24~25평형 안팎)", 84: "「국민 평형」(공급 33~35평형 안팎)", 114: "중대형(공급 43평형 안팎)" }[m] || ""}</td></tr>`).join("")}</tbody></table></div>
<p class="hint">1평 = 400/121㎡ ≈ 3.3058㎡. 「OO평형」은 보통 공급면적 기준이라 단지마다 달라요. 정확한 값은 분양 공고나 건축물대장을 확인하세요.</p>`, { scripts: ["t-calc.js"], fileTool: false });
}

// P2-45 직장인 돈 계산기 4종(연봉 실수령액 · 주휴수당 · 퇴직금 · 실업급여). 요율은 content/pay-rates-2026.mjs 한 곳,
// 계산식은 src/assets/pay-calc.js 한 벌(빌드의 연봉표도 같은 파일을 vm으로 불러 계산). 흐름: 입력 → 결과 → 한 줄 복사 → 다음 계산기
{
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src", "assets", "pay-calc.js"), "utf8"), ctx);
  const PC = ctx.PAYCALC;
  const wn = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
  const rates = `<script type="application/json" id="pay-rates">${JSON.stringify(PAY).replace(/</g, "\\u003c")}</script>`;
  const srcHtml = (keys) => `<section class="prose pay-src" aria-labelledby="pay-src-h"><h2 id="pay-src-h">기준·출처 (확인일 ${esc(PAY.checked)})</h2>
<ul>${PAY.sources.filter((x) => keys.includes(x.k)).map((x) => `<li><b>${esc(x.name)}</b> — <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.by)}<span class="sr"> (새 창, 외부 사이트)</span></a> · ${esc(x.date)}${x.check === "보도" ? " · <small>고시 원문 대신 공개 보도로 확인</small>" : ""}</li>`).join("")}</ul>
<p class="hint pay-basis">${PAY.basisNote}</p>
<p class="hint">요율은 해마다 바뀌어요. 이 계산기는 ${PAY.year}년 값으로 계산하는 <b>참고용 추정치</b>이고, 정확한 금액은 회사 급여 담당자나 해당 기관(국민연금공단·국민건강보험공단·국세청 홈택스·고용24)에서 확인하세요.</p></section>`;
  const tail = `<div class="tk-acts pay-acts"><button type="submit" class="btn big">계산하기</button><button type="button" class="btn ghost" data-copy>결과 한 줄 복사</button></div>`;
  // P2-67 max: 금액 칸 상한(원). 넘으면 t-pay.js가 계산하지 않고 결과 칸에 안내(연봉·월급, 평균임금은 넣는 방식에 따라 화면에서 바꿈)
  const money = (name, label, ph, { value = "", kor = true, help = "", max = 1e10 } = {}) => `<label${name === "amt" ? ' class="pay-amt-label"' : name === "wv" ? ' class="pay-wv-label"' : ""}>${label}<input name="${name}" type="text" inputmode="numeric" autocomplete="off" placeholder="${ph}"${value !== "" ? ` value="${value}"` : ""}${kor ? " data-kor" : ""} data-max="${max}">${help ? `<small class="hint">${help}</small>` : ""}</label>`;
  const box = (id, form) => `<div class="pay" data-pay="${id}"><form class="dd-form pay-form" autocomplete="off" novalidate>${form}${tail}</form><div class="dd-result pay-result" aria-live="polite"></div></div>${rates}`;
  const opts = { scripts: ["pay-calc.js", "t-pay.js"], fileTool: false };

  // 연봉 실수령액 (P2-67: 월급 칩 글자 Math.round — 2.2×100 = 220.00000000000003 표시 오류)
  {
    const ANN = [24, 28, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100].map((x) => x * 1e6);
    const rowsY = ANN.map((a) => { const r = PC.salary(PAY, { annual: a, nontax: 200000, family: 1, kids: 0, ratio: 1, date: PAY.checked }); return `<tr><th scope="row">${(a / 1e4).toLocaleString("ko-KR")}만원</th><td>${wn(r.gross)}</td><td>${wn(r.pension + r.health + r.ltc + r.employ)}</td><td>${wn(r.tax + r.local)}</td><td><b>${wn(r.net)}</b></td></tr>`; }).join("");
    utilPage(utilById.salary, box("salary", `
<fieldset class="seg"><legend>무엇을 넣을까요?</legend><label><input type="radio" name="mode" value="year" checked><span>연봉</span></label><label><input type="radio" name="mode" value="month"><span>월급</span></label></fieldset>
${money("amt", "연봉 (세전)", "예: 40,000,000")}
<div class="tk-quick pay-quick"><span class="hint">빠르게</span><div class="tk-chips">${[30, 40, 50, 60].map((m) => `<button type="button" class="chip pay-quick-y" data-fill="amt=${m * 1e6}">${m.toLocaleString("ko-KR")}00만</button>`).join("")}${[2.2, 2.5, 3, 4].map((m) => `<button type="button" class="chip pay-quick-m" data-fill="amt=${m * 1e6}" hidden>월 ${Math.round(m * 100)}만</button>`).join("")}</div></div>
<div class="row2">
  ${money("nontax", "비과세 (월)", "예: 200,000", { value: "200000", kor: false, help: "식대는 월 20만원까지 비과세", max: 1e9 })}
  <label>원천징수 비율<select name="ratio"><option value="80">80%</option><option value="100" selected>100% (기본)</option><option value="120">120%</option></select></label>
</div>
<div class="row2">
  <label>부양가족 수 (본인 포함)<input name="family" type="number" min="1" max="20" value="1" inputmode="numeric"></label>
  <label>8세~20세 자녀 수<input name="kids" type="number" min="0" max="10" value="0" inputmode="numeric"></label>
</div>
<label class="check pay-sev"><input type="checkbox" name="sev"> 연봉에 퇴직금이 들어 있어요 (13으로 나누기)</label>`), {
      ...opts,
      after: `<h2 class="dd-h">연봉별 실수령액 표 (${PAY.year}년, 본인 1명 · 비과세 식대 월 20만원)</h2>
<div class="table-wrap"><table class="dd-table pay-ytable"><thead><tr><th scope="col">연봉</th><th scope="col">세전 월급</th><th scope="col">4대보험</th><th scope="col">소득세+지방세</th><th scope="col">월 실수령액</th></tr></thead><tbody>${rowsY}</tbody></table></div>
<p class="hint">국민연금 기준소득월액 상한은 ${PAY.pension.periods[1].from.slice(0, 7).replace("-", "년 ")}월부터 ${PAY.pension.periods[1].max.toLocaleString("ko-KR")}원이에요. 간이세액표는 ${esc(PAY.sources.find((x) => x.k === "tax").date)} 기준이에요.</p>
${srcHtml(["pension", "health", "employ", "tax", "wage"])}`
    });
  }

  // 주휴수당
  utilPage(utilById.juhyu, box("juhyu", `
<div class="row2">
  ${money("wage", "시급", "예: 10,320", { value: String(PAY.minWage[PAY.year]), kor: false, help: `${PAY.year}년 최저임금 ${PAY.minWage[PAY.year].toLocaleString("ko-KR")}원`, max: 1e6 })}
  <label>일주일 근무시간<input name="hours" type="number" min="0" max="80" step="0.5" value="20" inputmode="decimal"></label>
</div>
<div class="tk-quick pay-quick"><span class="hint">주 근무시간</span><div class="tk-chips">${[15, 20, 25, 30, 40].map((h) => `<button type="button" class="chip" data-fill="hours=${h}">${h}시간</button>`).join("")}</div></div>
<details class="pay-more"><summary>하루 시간 × 일수로 넣기</summary><div class="row2"><label>하루 근무시간<input name="dh" type="number" min="0" max="24" step="0.5" inputmode="decimal" placeholder="예: 5"></label><label>일주일 근무일수<input name="dn" type="number" min="0" max="7" step="1" inputmode="numeric" placeholder="예: 4"></label></div><p class="hint">휴게시간(4시간에 30분 이상)은 빼고 넣으세요.</p></details>`), { ...opts, after: srcHtml(["wage", "weekly"]) });

  // 퇴직금
  utilPage(utilById.severance, box("severance", `
<div class="row2">
  <label>입사일<input type="date" name="start" min="1970-01-01" max="2100-12-31"></label>
  <label>마지막 근무일<input type="date" name="last" min="1970-01-01" max="2100-12-31"></label>
</div>
${money("wage", "월급 (세전, 기본급 + 고정 수당)", "예: 3,000,000", { max: 1e9 })}
${money("wage3", "퇴직 전 3개월 임금 총액 (세전)", "월급을 넣으면 × 3이 들어가요", { help: "달마다 다르면 실제 3개월 합계로 고쳐 넣으세요", max: 3e9 })}
<div class="row2">
  ${money("bonus", "1년 동안 받은 상여금", "예: 4,000,000", { help: "3/12만 반영" })}
  ${money("leave", "연차수당 (전년도 미사용분)", "예: 300,000", { help: "3/12만 반영", max: 1e9 })}
</div>
<details class="pay-more"><summary>1일 통상임금도 넣기 (선택)</summary>${money("ord", "1일 통상임금", "예: 110,000", { kor: false, help: "평균임금이 통상임금보다 적으면 통상임금으로 계산해요(근로기준법 제2조②)", max: 1e8 })}</details>`), {
    ...opts,
    after: srcHtml(["severance"])
  });

  // 실업급여
  {
    const D = PAY.unemp.days, H = ["1년 미만", "1년 이상 3년 미만", "3년 이상 5년 미만", "5년 이상 10년 미만", "10년 이상"];
    utilPage(utilById.unemp, box("unemp", `
<fieldset class="seg"><legend>퇴사(이직)한 해</legend>${Object.keys(PAY.unemp.dayCap).map((y) => `<label><input type="radio" name="year" value="${y}"${+y === UNEMP_Y ? " checked" : ""}><span>${y}년</span></label>`).join("")}</fieldset>
<fieldset class="seg"><legend>평균임금 넣는 방법</legend><label><input type="radio" name="wmode" value="month" checked><span>월 평균 임금</span></label><label><input type="radio" name="wmode" value="day"><span>1일 평균임금</span></label></fieldset>
${money("wv", "퇴직 전 월 평균 임금 (세전)", "예: 3,000,000", { max: 1e9 })}
<div class="row2">
  <label>퇴사일 기준 나이 (만)<input name="age" type="number" min="15" max="99" value="35" inputmode="numeric"></label>
  <label>고용보험 가입기간<select name="period">${H.map((h, i) => `<option value="${i}"${i === 1 ? " selected" : ""}>${h}</option>`).join("")}</select></label>
</div>
<div class="row2">
  <label>1일 소정근로시간<input name="hours" type="number" min="1" max="8" step="0.5" value="8" inputmode="decimal"><small class="hint">하한액 계산에 써요(최대 8시간)</small></label>
  <label class="check pay-dis"><input type="checkbox" name="dis"> 장애인이에요 (50세 이상 표 적용)</label>
</div>`), {
      ...opts,
      after: `<h2 class="dd-h">소정급여일수 표 (고용보험법 별표 1)</h2>
<div class="table-wrap"><table class="dd-table"><thead><tr><th scope="col">고용보험 가입기간</th><th scope="col">50세 미만</th><th scope="col">50세 이상·장애인</th></tr></thead><tbody>${H.map((h, i) => `<tr><th scope="row">${h}</th><td>${D.under50[i]}일</td><td>${D.over50[i]}일</td></tr>`).join("")}</tbody></table></div>
<p class="hint">${UNEMP_Y}년 1월 1일 이후 이직자는 하루 상한 ${wn(PAY.unemp.dayCap[UNEMP_Y])}, 하한 ${wn(PAY.minWage[UNEMP_Y] * PAY.unemp.minRatio * 8)}(1일 8시간 기준)이에요. 상한은 이직일 기준이라 ${UNEMP_Y - 1}년에 그만뒀다면 ${wn(PAY.unemp.dayCap[UNEMP_Y - 1])}이에요. ${UNEMP_Y + 1}년 이직자의 상한(개편 논의 중)은 확정 고시를 확인하면 반영할게요(2027년 1월 첫 주 갱신 예정).</p>
${srcHtml(["unemp", "wage"])}`
    });
  }
}

// PDF JPG 변환 (pdf.js + worker 직접 호스팅)
utilPage(utilById.pdf2img, `${stepsHtml()}${dropHtml({ accept: ".pdf,application/pdf", label: "이미지로 바꿀 PDF 파일을 넣어 주세요", limit: "PDF 1개 · 100MB까지 · 한 번에 300쪽까지", safe: false })}
<div class="tk-opts" hidden>
  <p class="tk-info"></p>
  <div class="row2">
    <label>형식<select name="format"><option value="jpg" selected>JPG</option><option value="png">PNG</option></select></label>
    <label>해상도<select name="dpi"><option value="72">72dpi (작게)</option><option value="96">96dpi</option><option value="150" selected>150dpi (화면용)</option><option value="200">200dpi</option><option value="300">300dpi (인쇄용)</option></select></label>
  </div>
  <label>바꿀 페이지 (선택)<input name="range" inputmode="text" autocomplete="off" placeholder="비워 두면 전체"></label>
</div>
${pvHtml("pdf2img", { limit: "파일 하나 100MB, 한 번에 300쪽까지", lost: "양식 칸에 적은 값, 주석, 동영상은 이미지에 안 나올 수 있어요. 글꼴이 안 든 문서는 비슷한 글꼴로 그려져요." })}
${tkTail("이미지로 바꾸기")}`, { vendor: ["fflate.min.js"], scripts: ["t-pdf2img.js"] });

// 타이머
utilPage(utilById.timer, `<button type="button" class="tm-fs-close" data-fs-close hidden>전체 화면 닫기 ✕</button><div class="tm-face" aria-live="off"><span class="tm-state">대기</span><div class="clock" role="timer" aria-label="남은 시간">00:00</div><div class="tm-bar" aria-hidden="true"><i></i></div></div>
<form class="tm-form" autocomplete="off">
  <p class="tm-head">시간 직접 정하기</p>
  <div class="tm-inputs"><div class="tm-field"><span class="tm-lab">시</span><button type="button" class="tm-step" data-step="h" data-d="1" aria-label="시 늘리기">▲</button><input type="number" name="h" min="0" max="99" value="0" inputmode="numeric" aria-label="시"><button type="button" class="tm-step" data-step="h" data-d="-1" aria-label="시 줄이기">▼</button></div><div class="tm-field"><span class="tm-lab">분</span><button type="button" class="tm-step" data-step="m" data-d="1" aria-label="분 늘리기">▲</button><input type="number" name="m" min="0" max="59" value="5" inputmode="numeric" aria-label="분"><button type="button" class="tm-step" data-step="m" data-d="-1" aria-label="분 줄이기">▼</button></div><div class="tm-field"><span class="tm-lab">초</span><button type="button" class="tm-step" data-step="s" data-d="1" aria-label="초 늘리기">▲</button><input type="number" name="s" min="0" max="59" value="0" inputmode="numeric" aria-label="초"><button type="button" class="tm-step" data-step="s" data-d="-1" aria-label="초 줄이기">▼</button></div></div>
  <div class="tm-quick" aria-label="빠르게 정하기"><span class="tm-qlab">빠르게</span>${[1, 3, 5, 10, 15, 30, 60].map((m) => `<button type="button" class="chip" data-quick="${m}">${m}분</button>`).join("")}</div>
  <div class="tm-btns"><button type="button" class="btn big" data-start>시작</button><button type="button" class="btn big ghost" data-pause disabled>일시정지</button><button type="button" class="btn ghost" data-reset>초기화</button></div>
  <div class="tm-btns tm-view"><button type="button" class="btn ghost" data-fullscreen>전체 화면</button><button type="button" class="btn ghost" data-pip>PiP 모드</button><button type="button" class="btn ghost" data-preview>소리 미리 듣기</button></div>
  <p class="hint pip-hint" hidden></p>
  <button type="button" class="btn big tm-silence" data-silence hidden>알림 끄기</button>
</form>
<p class="safe">설정한 시간은 저장하거나 전송하지 않습니다. 시작 전에 「소리 미리 듣기」로 소리가 나는지 확인해 주세요. 휴대폰은 화면이 꺼지면 알림이 늦거나 울리지 않을 수 있어요.</p>`, { scripts: ["t-time.js"], fileTool: false });

// 스톱워치
utilPage(utilById.stopwatch, `<button type="button" class="tm-fs-close" data-fs-close hidden>전체 화면 닫기 ✕</button><div class="tm-face"><span class="tm-state">Space 시작·정지 · L 랩 · R 초기화</span><div class="clock" role="timer" aria-label="경과 시간">00:00.00</div></div>
<div class="tm-btns"><button type="button" class="btn big" data-go>시작</button><button type="button" class="btn ghost" data-lap disabled>랩</button><button type="button" class="btn ghost" data-reset disabled>초기화</button></div>
<div class="tm-btns tm-view"><button type="button" class="btn ghost" data-fullscreen>전체 화면</button><button type="button" class="btn ghost" data-pip>PiP 모드</button></div>
<p class="hint pip-hint" hidden></p>
<div class="laps table-wrap" hidden><table class="dd-table"><thead><tr><th scope="col">랩</th><th scope="col">구간</th><th scope="col">누적</th></tr></thead><tbody></tbody></table></div>
<p class="safe">기록은 저장하거나 전송하지 않습니다. 페이지를 닫으면 사라져요.</p>`, { scripts: ["t-time.js"], fileTool: false });

// 오픈소스 고지
{
  const p = "/licenses/";
  const libs = [
    ["pdf-lib", "1.17.1", "MIT", "https://github.com/Hopding/pdf-lib", "PDF 합치기 · PDF 나누기 · JPG PDF 변환"],
    ["fflate", "0.8.3", "MIT", "https://github.com/101arrowz/fflate", "PDF 나누기 · 이미지 용량 줄이기 · PDF JPG 변환의 zip 묶기"],
    ["pdf.js (pdfjs-dist, legacy build)", "6.4.299", "Apache-2.0", "https://github.com/mozilla/pdf.js", "PDF JPG 변환 (함께 둔 CMap: Adobe BSD-3, 이미지 디코더 wasm: OpenJPEG BSD-2·PDFium BSD-3·qcms MIT, ICC: CC0)"],
    ["korean-lunar-calendar", "0.4.0", "MIT", "https://github.com/usingsky/korean_lunar_calendar_js", "사주팔자 음력 변환표 대조 (변환표 자체는 한국천문연구원 음양력 자료로 만듦)"], // P2-22
    ["astronomia (VSOP87D 지구 계수)", "4.2.0", "MIT", "https://github.com/commenthol/astronomia", "사주팔자 절기 시각 계산에 쓰는 VSOP87 계수 (계수 일부를 덜어 내 직접 둠)"], // P2-22
    ["Galmuri (Galmuri11 Bold 글꼴)", "2.40.3", "SIL OFL 1.1", "https://github.com/quiple/galmuri", "지옥에서 살아남기 게임 화면 글꼴 (이 사이트에 직접 둠, 라이선스 전문: /assets/vendor/galmuri/OFL.txt)"], // P2-27
    ["libheif", "1.23.5", "LGPL-3.0", "https://github.com/strukturag/libheif", "HEIC JPG 변환 (HEIF 파일 해석, Emscripten wasm 빌드 libheif-emscripten v1.23.5)"], // P2-47
    ["qrcode-generator", "2.0.4", "MIT", "https://github.com/kazuhikoarase/qrcode-generator", "QR코드 생성기 (QR코드 부호화. 라이선스 전문: /assets/vendor/qrcode-generator/LICENSE. QR Code는 DENSO WAVE의 등록상표)"], // P2-48
    ["libde265", "1.0.15", "LGPL-3.0", "https://github.com/strukturag/libde265", "HEIC JPG 변환 (HEVC 영상 디코더, libheif.wasm 안에 함께 묶여 있음)"], // P2-47
    ["MediaPipe Tasks Vision (@mediapipe/tasks-vision) + MagicTouch 모델(Google)", "0.10.35", "Apache-2.0", "https://github.com/google-ai-edge/mediapipe", "배경 지우기 (모델 카드: https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MagicTouch.pdf, 전문: /assets/vendor/mediapipe/LICENSE)"], // P2-26
  ];
  // P2-47: 본문에 「HEIC 변환 엔진(LGPL-3.0) 소스 코드」 절(#libheif) 추가
  const body = `${crumbHtml([["홈", "/"], ["오픈소스 고지", p]])}<article class="prose doc"><h1>오픈소스 고지</h1>
<p>${esc(cfg.siteName)}의 일부 툴은 아래 오픈소스 소프트웨어를 사용합니다. 라이브러리 파일은 공식 배포본(npm 패키지)을 고치지 않고 이 사이트에 직접 올려 두었고, 해당 툴 페이지에서만 불러옵니다. 외부 CDN에서 불러오지 않습니다.</p>
<div class="table-wrap"><table class="lic"><thead><tr><th scope="col">라이브러리</th><th scope="col">버전</th><th scope="col">라이선스</th><th scope="col">쓰는 곳</th></tr></thead><tbody>${libs.map(([n, v, l, url, where]) => `<tr><th scope="row"><a href="${url}" rel="noopener">${n}</a></th><td>${v}</td><td>${l}</td><td>${esc(where)}</td></tr>`).join("")}</tbody></table></div>
<p>각 라이브러리에 함께 묶여 있는 하위 라이브러리(pako, jszip, underscore 등)와 라이선스 전문은 <a href="${u("/assets/vendor/LICENSES.txt")}">라이선스 전문(LICENSES.txt)</a>에서 확인할 수 있어요. jszip은 MIT와 GPLv3 이중 라이선스이며, ${esc(cfg.siteName)}는 MIT 조건으로 사용합니다. GPL·AGPL 조건으로만 쓸 수 있는 코드는 사용하지 않습니다.</p>
<h2 id="libheif">HEIC 변환 엔진(LGPL-3.0) 소스 코드</h2>
<p>「HEIC JPG 변환」은 브라우저가 HEIC를 직접 열지 못할 때 libheif 1.23.5와 libde265 1.0.15를 Emscripten으로 빌드한 공식 배포본(<a href="https://github.com/catdad-experiments/libheif-emscripten/releases/tag/v1.23.5" rel="noopener">libheif-emscripten v1.23.5</a>)을 고치지 않고 그대로 씁니다. 두 라이브러리는 GNU LGPL v3로 배포되며, 이 사이트의 변환 코드와는 별도 파일(libheif.js, libheif.wasm)로 불러오므로 같은 인터페이스의 다른 버전으로 바꿔 넣을 수 있습니다.</p>
<ul>
<li>고지와 빌드 정보(버전·SHA-256): <a href="${u("/assets/vendor/libheif/NOTICE.txt")}">NOTICE.txt</a></li>
<li>라이선스 전문(LGPL v3·GPL v3): <a href="${u("/assets/vendor/libheif/LICENSE-libheif.txt")}">libheif</a> · <a href="${u("/assets/vendor/libheif/LICENSE-libde265.txt")}">libde265</a></li>
<li>소스 코드(이 사이트 사본): <a href="${u("/assets/vendor/libheif/source/libheif-1.23.5.tar.gz")}">libheif-1.23.5.tar.gz</a> · <a href="${u("/assets/vendor/libheif/source/libde265-1.0.15.tar.gz")}">libde265-1.0.15.tar.gz</a> · 빌드 설정 <a href="${u("/assets/vendor/libheif/source/libheif-emscripten-v1.23.5_emscripten.yml")}">emscripten.yml</a>, <a href="${u("/assets/vendor/libheif/source/libheif-emscripten-v1.23.5_dist-prep.sh")}">dist-prep.sh</a></li>
<li>원본 저장소: <a href="https://github.com/strukturag/libheif/releases/tag/v1.23.5" rel="noopener">libheif v1.23.5</a> · <a href="https://github.com/strukturag/libde265/releases/tag/v1.0.15" rel="noopener">libde265 v1.0.15</a></li>
</ul>
<h2 id="hwp-spec">한글 문서 형식(HWP)</h2><p>${HWP_SPEC_NOTE} 「한글 파일 뷰어·PDF 변환」의 HWP 해석기는 한컴이 공개한 「한글 문서 파일 형식 5.0」 문서를 보고 직접 만들었고, 외부 HWP 해석 라이브러리는 쓰지 않습니다. 한컴은 이 문서를 참고해 만든 결과물의 정확성을 보증하지 않습니다.</p>
<h2>글꼴</h2><p>본문 글꼴 Pretendard와 제목 글꼴 Black Han Sans는 SIL Open Font License 1.1 글꼴입니다. 두 글꼴은 각각 jsDelivr와 Google Fonts에서 불러오며, 이 요청에는 파일이나 입력한 글이 포함되지 않습니다.</p>
<p class="hint">고지에 빠진 내용이 있다면 <a href="${u("/contact/")}">문의</a>로 알려 주세요.</p></article>`;
  write(p, layout({ title: "오픈소스 고지", desc: `${cfg.siteName}가 사용하는 오픈소스 라이브러리와 라이선스 안내`, path: p, body }));
}

// P2-63b 역세권 아파트 지도 (본문·데이터 변환은 content/aptmap.mjs, 화면은 src/assets/aptmap-core.js · aptmap.js). 화면 계산이 파이프라인(scripts/aptmap/logic.mjs)과 다르면 빌드 실패
{
  const tool = utilById.aptmap, g = toolText.aptmap;
  if (!g) throw new Error("tools.aptmap 원고 없음");
  const next = recoIds(tool); // P2-77 같은 분류 → 다음 툴 → 나머지(본 사이트 툴만)
  const r = await (await import("./content/aptmap.mjs")).default({ more: MORE, root: ROOT, dist: DIST, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlotFixed, recoRows, favBtn, esc, t, u, abs, warnings, tool, guide: g, csp: CSP, buildV: BUILD_V, next, common: toolCommonHtml(tool), guides: toolGuideHtml(tool), cat: { name: UCATS[tool.cat].name, path: `/${tool.cat}/` } }); // P2-78 이동 경로·머리 표시 = 상황별 묶음
  console.log(`  아파트 지도: 단지 ${r.n}곳, 데이터 ${Math.round(r.raw / 1024)}KB (gzip ${Math.round(r.gz / 1024)}KB), 화면 계산 대조 ${r.checks}건 통과, 카카오 JS 키 ${r.key ? "있음" : "없음"}`);
  console.log(`  아파트 지도 시·도 요약(P2-63c): ${r.regions.length}쪽(${r.regions.map((x) => `${x.name} ${x.n}${x.noindex ? "(noindex)" : ""}`).join(", ")}), 원본 대조 ${r.regionChecks}건 통과${r.regionsEmpty?.length ? `, 단지 0곳이라 안 만든 시·도: ${r.regionsEmpty.join("·")}` : ""}`); // P2-63c
}

// 정보 페이지
const INFO =["about", "privacy", "terms", "disclaimer", "contact"];
for (const k of INFO) {
  const d = pages[k];
  const p = `/${k}/`;
  const extra = k === "contact" ? `<p class="contact-mail">📮 <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a></p>` : "";
  const aboutTail = k === "about" ? `<h2>더 알아보기</h2><ul class="about-links"><li><a href="${u("/updates/")}">업데이트 기록</a>: 새로 만든 툴과 고친 문제를 날짜별로</li><li><a href="${u("/editorial/")}">작성·검수 기준</a>: 설명을 쓰고 확인하는 규칙</li><li><a href="${u("/guide/")}">툴 사용 가이드</a>: 자주 막히는 곳과 푸는 법</li><li><a href="${u("/contact/")}">문의</a>: 오류 제보와 의견, <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a></li></ul>` : ""; // P2-75
  const body = `${crumbHtml([["홈", "/"], [d.title, p]])}<article class="prose doc"><h1>${t(d.title)}</h1>${extra}${blocks(d.body.filter((b) => !b.when || (b.when === "ga") === !!cfg.gaId), "h2")}${aboutTail}</article>`; // when: "ga" 항목은 GA_ID가 있을 때만, "noGa"는 없을 때만
  write(p, layout({ title: fill(d.title), desc: `${cfg.siteName} ${fill(d.title)}`, path: p, body }));
}
// 작성·검수 기준
{
  const p = "/editorial/";
  const body = `${crumbHtml([["홈", "/"], ["작성·검수 기준", p]])}<article class="prose doc"><h1>작성·검수 기준</h1>
<p>${esc(cfg.siteName)}는 「필요한 일을 빨리 끝내되, 대충 만들지 않는다」를 원칙으로 툴과 콘텐츠를 만들어요. 모든 툴 설명과 오락실 해설은 아래 기준을 거쳐 공개합니다.</p>
<h2>0. 툴은 실제 파일로 확인하고, 한계를 적어요</h2><p>툴은 공개 전에 실제 PDF·이미지·워드 파일로 끝까지 실행해 결과 파일이 열리는지, 쪽수와 이미지 크기가 맞는지 확인합니다. 툴마다 사용법, 예시, 자주 묻는 질문과 함께 할 수 없는 것(한계)을 적고, 원본 모양을 그대로 재현하지 못하는 툴에는 「베타」와 경고를 붙여요. 툴에 넣은 파일은 서버로 전송하지 않습니다.</p>
<h2>1. 직접 쓰고 사람이 검수해요</h2><p>툴 설명, 해설과 운세 문구는 다른 사이트의 문장을 옮기지 않고 직접 작성합니다. 초안 작성에 도구의 도움을 받더라도, 공개 전에 운영자가 한 문장씩 읽고 사실관계와 표현을 확인해요.</p>
<h2>2. 단정하지 않아요</h2><p>운세와 성격 해설은 「~할 수 있어요」, 「참고해 보세요」처럼 가능성으로 표현합니다. 건강이 좋아진다거나 돈이 들어온다는 식의 결과를 보장하는 문구, 특정 관계를 맺거나 끊으라고 권하는 문구는 쓰지 않아요.</p>
<h2>3. 계산은 투명하게 공개해요</h2><p>만 나이, 띠, 별자리, 이름 궁합, 반응속도처럼 계산이 들어가는 도구는 각 페이지의 「결과 해석 가이드」에 계산 방식을 적어 둡니다. 띠는 입춘 기준, 별자리는 일반적으로 쓰이는 날짜 구간을 따르며 경계 날짜는 해마다 하루쯤 달라질 수 있어요.</p>
<h2>4. 개인정보를 받지 않아요</h2><p>생년월일과 이름은 사용자의 브라우저 안에서만 계산하고 서버로 보내거나 저장하지 않습니다. 운세·궁합 결과의 공유 링크와 공유 이미지에도 입력한 이름이나 생년월일은 들어가지 않아요. 다만 사다리타기·돌림판의 「공정성 링크」는 같은 결과를 다시 보여 주기 위해 입력한 이름과 항목을 링크에 담으니, 실명 대신 별명을 써도 돼요.</p>
<h2>5. 권리를 존중해요</h2><p>실존 인물의 사진이나 다른 서비스의 이미지·게임 규칙·명칭을 가져다 쓰지 않습니다. 16유형 성격 테스트는 대중적인 4축 모델을 참고한 자체 제작 간이 테스트이며 공식 검사와 무관해요.</p>
<h2>6. 고칠 점은 바로 고쳐요</h2><p>잘못된 내용이나 불편한 표현을 발견하셨다면 <a href="${u("/contact/")}">문의</a>로 알려 주세요. 확인 후 빠르게 수정하겠습니다.</p>
<p class="hint">운영: ${esc(cfg.operator)}</p></article>`;
  write(p, layout({ title: "작성·검수 기준", desc: `${cfg.siteName}가 테스트와 해설을 만들고 검수하는 기준을 소개합니다.`, path: p, body }));
}

// P2-15 펭귄 RPG (본문은 content/rpg.mjs, 게임은 src/assets/rpg-*.js)
(await import("./content/rpg.mjs")).default({ more: MORE, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlot, esc, t, u, abs, textLen, warnings });
// P2-22 사주팔자 (본문·검증은 content/saju.mjs, 계산은 src/assets/saju-*.js). 검증표가 하나라도 어긋나면 빌드 실패
(await import("./content/saju.mjs")).default({ more: MORE, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlot, esc, t, u, abs, textLen, warnings, root: ROOT, reco: recoHtml(["tarot", "today", "personality"]) }); // P2-58 사주 → 타로·띠별 운세 NEXT
// P2-27 지옥에서 살아남기 (본문·데이터 검사는 content/hell.mjs, 게임은 src/assets/hell-*.js)
(await import("./content/hell.mjs")).default({ more: MORE, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlot, esc, t, u, abs, textLen, warnings, root: ROOT });
// P2-28 헬조선에서 살아남기 (본문·데이터 검사는 content/hell-chosun.mjs, 게임은 src/assets/hell-chosun-*.js + P2-27 엔진)
(await import("./content/hell-chosun.mjs")).default({ more: MORE, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlot, esc, t, u, abs, textLen, warnings, root: ROOT });
// P2-74 커닝냥이(이름은 src/assets/examcat-data.js NAME). 본문·데이터·금지어 검사는 content/examcat.mjs, 게임은 src/assets/examcat-*.js
(await import("./content/examcat.mjs")).default({ more: MORE, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, adSlot, esc, t, u, abs, textLen, warnings, root: ROOT, reco: recoHtml(["hell", "mines", "stack"]), fav: favBtn(toolById.examcat, "fav-title") });

// P2-75 가이드 구역(/guide/ + 글 페이지). 원고: content/guides/*.md|*.mjs, 그림: src/assets/guide/
const GUIDE_REPORT = GUIDE_MOD.buildGuides({ more: MORE, list: GUIDES, root: ROOT, cfg, write, layout, crumbHtml, crumbs, faqHtml, faqLd, recoRows, anyById, esc, fill, u, abs, warnings, orgId: ORG_ID, adSlot });

// P2-75 업데이트 기록(/updates/). 원고: content/updates.mjs(배포할 때 맨 위에 한 덩어리 추가)
{
  const p = "/updates/";
  const KIND = { new: "새로 나옴", better: "개선", fix: "고침", voice: "의견 반영", info: "안내" };
  for (let i = 1; i < UPDATES.length; i++) if (!(UPDATES[i - 1].d > UPDATES[i].d)) throw new Error(`updates.mjs 날짜 순서(최신이 위): ${UPDATES[i - 1].d} → ${UPDATES[i].d}`);
  for (const to of INTRO_LINKS) if (!pageHtml.has(to)) warnings.push(`pages.mjs 소개 글: 없는 주소 ${to}`); // P2-86
for (const g of UPDATES) for (const x of g.items) if (!KIND[x.kind]) throw new Error(`updates.mjs ${g.d}: kind 「${x.kind}」 없음`);
  const items = [["홈", "/"], ["업데이트 기록", p]];
  const nVoice = UPDATES.reduce((n, g) => n + g.items.filter((x) => x.kind === "voice").length, 0);
  const body = `${crumbHtml(items)}
<article class="updates">
  <header class="page-head"><h1>업데이트 기록</h1><p class="lead">${esc(cfg.siteName)}에서 새로 만든 툴과 고친 문제를 날짜별로 적어요. 써 본 분들 의견으로 바꾼 것도 여기 남겨요. 최근 기록이 맨 위예요.</p>
  </header>
  ${UPDATES.map((g) => `<section class="upd-day" aria-labelledby="d-${g.d}"><h2 id="d-${g.d}"><time datetime="${g.d}">${koDate(g.d)}</time></h2><ul>${g.items.map((x) => `<li class="upd-${x.kind}"><span class="upd-kind">${KIND[x.kind]}</span><span class="upd-t">${t(x.t)}${x.go && !(SPLIT && isPlayPath(x.go)) /* P2-77 오락실로 옮긴 항목은 바로 가기 없이 기록만 */ ? ` <a href="${u(x.go)}">바로 가기 ›</a>` : ""}</span></li>`).join("")}</ul></section>`).join("\n  ")}
  <section class="prose"><h2>오류를 발견하셨나요?</h2><p>툴이 이상하게 동작하거나 설명이 틀렸다면 <a href="${u("/contact/")}">문의</a>로 알려 주세요. 확인해서 고친 내용은 이 페이지에 남겨요. 툴과 해설을 만드는 기준은 <a href="${u("/editorial/")}">작성·검수 기준</a>에 적어 두었어요.</p></section>
</article>`;
  write(p, layout({ title: "업데이트 기록 — 새 툴·개선·의견 반영 내역", desc: `${cfg.siteName} 업데이트 기록: 새로 만든 툴, 고친 문제, 써 본 분들의 의견을 반영한 내용을 날짜별로 정리했어요. 마지막 기록 ${koDate(UPDATES[0].d)}.`, path: p, body, jsonld: [crumbs(items)] }));
}

// 404
write("/404.html", layout({ title: "페이지를 찾을 수 없어요", desc: "요청하신 페이지를 찾을 수 없어요.", path: "/404.html", noindex: true, body: `<section class="hero"><h1>앗, 길을 잃었어요</h1><p class="lead">주소가 바뀌었거나 없는 페이지예요. 대신 많이 쓰는 툴로 가 보세요.</p></section>${recoHtml(["pdfmerge", "img2pdf", "charcount", "heic"], "많이 쓰는 툴") /* P2-77 띠별 운세 → HEIC */}` }));

// P2-25 즐겨찾기 색인: favs.js가 쓰는 { id: { t, p, c } } (외부 링크·준비 중 항목 제외)
{
  const favIdx = {};
  UTILS.forEach((x) => { favIdx[x.id] = { t: x.title, p: u(x.path), c: catName(x.cat) }; });
  TOOLS.forEach((x) => { favIdx[x.id] = { t: x.title, p: u(x.path), c: playCat(x) }; }); // P2-49 id는 그대로, 주소·분류만 새로
  favIdx.hwp2pdf = { ...favIdx.hwpview, a: "hwpview" }; // P2-64d 옛 「한글 PDF 변환」 즐겨찾기 → 통합 페이지
  favIdx.word2pdf = { ...favIdx.docx2pdf, a: "docx2pdf" }; // P2-65 옛 「워드 PDF 변환(간단)」을 즐겨찾기에 담아 둔 사용자 → 새 워드 PDF 변환으로(UTILS 뒤에 넣어 현재 페이지 판별은 docx2pdf가 먼저)
  if (PLAY_FAMILY) favIdx.family = { t: FAMILY.name, p: FAMILY.url, c: `${CHAT.name} · 새 창`, x: 1 }; // 외부 사이트 // P2-61 분류명 = 새 서랍 이름 // P2-77 랜덤채팅 링크 내림(대표님 결정)
  fs.writeFileSync(path.join(DIST, "assets", "fav-index.js"), `window.FAV_INDEX=${JSON.stringify(favIdx).replace(/</g, String.fromCharCode(92) + "u003c")};\n`);
}

// sitemap / robots / rss
const today = kstDate(); // 한국 날짜(YYYY-MM-DD)
// P2-35 lastmod: 매일 자정 재빌드 때 모든 페이지가 「오늘 수정」으로 나오면 Google이 lastmod를 믿지 않음 → 페이지 내용이 실제로 바뀐 날만 기록.
// seo-lastmod.json = { 경로: [내용 지문, 날짜] }. 지문은 주소(SITE_URL)·빌드 버전·연도를 지운 HTML로 만들어 로컬·배포 빌드가 같은 값을 냄.
// 로컬 빌드가 이 파일을 갱신하고(커밋에 포함), 배포(CI) 빌드는 읽기만 함. 지문이 다르면 그날 날짜를 씀(오늘의 운세처럼 매일 바뀌는 페이지).
const LASTMOD_FILE = path.join(ROOT, "seo-lastmod.json");
const lastmodDb = fs.existsSync(LASTMOD_FILE) ? JSON.parse(fs.readFileSync(LASTMOD_FILE, "utf8")) : {};
const fingerprint = (html) => {
  let h = html.split(cfg.siteUrl).join("@SITE");
  if (cfg.basePath) h = h.split(`${cfg.basePath}/`).join("/").split(`data-base="${cfg.basePath}"`).join('data-base=""');
  h = h.replace(/\?v=[a-z0-9]+/g, "").replace(/© \d{4}/g, "©").replace(/<meta name="(google|naver)-site-verification"[^>]*>/g, ""); // 소유 확인 값은 배포 변수에만 있음
  let x = 2166136261; for (let i = 0; i < h.length; i++) { x ^= h.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } // FNV-1a 32bit
  return x.toString(36) + "." + h.length.toString(36);
};
const lastmod = {};
for (const p of sitemap) {
  const fp = fingerprint(pageHtml.get(p) || "");
  const prev = lastmodDb[p];
  lastmod[p] = prev && prev[0] === fp ? prev[1] : today;
  lastmodDb[p] = [fp, lastmod[p]];
}
// P2-75 툴 페이지 「마지막 업데이트」 자리표시 → 날짜(색인 페이지는 sitemap lastmod, 그 밖에는 기록된 날 또는 오늘)
let nToolMeta = 0;
for (const [p, html] of pageHtml) {
  if (!html.includes(LM_ISO)) continue;
  const d = lastmod[p] || lastmodDb[p]?.[1] || today;
  fs.writeFileSync(path.join(DIST, p.endsWith("/") ? p + "index.html" : p), html.split(LM_ISO).join(d).split(LM_KO).join(koDate(d)).split(TODAY_PH).join(koDate(BUILD_DAY))); // P2-78 월급·퇴사 계산기 기준일
  nToolMeta++;
}
// P2-77 오락실 첫 화면(분리할 때만): 경로 「/」가 본 사이트 홈과 겹쳐서 sitemap·lastmod 키를 「play:/」로 따로 둠
const PLAY_HOME_KEY = "play:/";
const playHomeOut = SPLIT ? layout({ title: `${cfg.playName} — 무료 게임·띠별 운세·타로·투자 연습`, fullTitle: true, wide: true, scripts: ["home.js"], desc: `${cfg.playName}: 펭귄 RPG, 헬조선에서 살아남기, 지뢰찾기 같은 게임과 오늘의 띠별 운세, 무료 타로·사주, 16유형 성격 테스트, 투자 연습 툴을 가입 없이 바로. 투자 연습 툴은 투자 권유가 아니에요.`, path: "/", site: "play-home", body: playHomeHtml() }) : "";
if (SPLIT) {
  const fp = fingerprint(playHomeOut), prev = lastmodDb[PLAY_HOME_KEY];
  lastmod[PLAY_HOME_KEY] = prev && prev[0] === fp ? prev[1] : today;
  lastmodDb[PLAY_HOME_KEY] = [fp, lastmod[PLAY_HOME_KEY]];
}
if (!process.env.CI) fs.writeFileSync(LASTMOD_FILE, "{\n" + [...sitemap, ...(SPLIT ? [PLAY_HOME_KEY] : [])].map((p) => `${JSON.stringify(p)}: ${JSON.stringify(lastmodDb[p])}`).join(",\n") + "\n}\n");

// ---------- P2-77 두 결과물로 나누기: dist(펭귄 툴즈) + dist-play(펭귄 오락실) ----------
const mainMap = sitemap.filter((p) => !SPLIT || !isPlayPath(p));
const playMap = SPLIT ? sitemap.filter(isPlayPath) : [];
const MIG_RE = "^(penguin-rpg-|hell31-|hellchosun-|nalgi-|examcat-|sehwa-mines|pt_theme$)"; // 게임 저장·최고 기록·순위 닉네임·즐겨찾기·화면 모드(src/assets/app.js와 같은 목록)
// 본 사이트 옛 주소 → 오락실 새 주소. 이 기기의 게임 기록을 주소 # 뒤에 한 번만 실어 보냄(app.js가 오락실 쪽에 없는 값만 넣음). 광고·통계 스크립트 없음
const stubHtml = (to) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(cfg.playName)}로 옮겼어요</title><meta name="robots" content="noindex,follow"><link rel="canonical" href="${to}"><script>(function(){var to=${JSON.stringify(to)},q=location.search,h=location.hash;try{if(!h&&!localStorage.getItem("pt-mig-done")){var o={},n=0,re=new RegExp(${JSON.stringify(MIG_RE)});for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(re.test(k)){o[k]=localStorage.getItem(k);n++}}var s=n?encodeURIComponent(JSON.stringify(o)):"";if(s&&s.length<60000)h="#pt-mig="+s;localStorage.setItem("pt-mig-done","1")}}catch(e){}location.replace(to+q+h)})()</script><meta http-equiv="refresh" content="0;url=${to}"></head><body><p>이 페이지는 <a href="${to}">${esc(cfg.playName)}(${esc(new URL(cfg.playUrl).host)})</a>로 옮겼어요.</p></body></html>`;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RE_ABS = new RegExp(reEsc(cfg.siteUrl) + "(/[^\"'\\s<>\\\\)]*)", "g");
// 한 사이트 안에서 쓰던 주소를 나눈 뒤에 맞게: 다른 쪽으로 가는 링크는 절대 주소로, 절대 주소(canonical·구조화 데이터)는 오락실 경로면 play 주소로
function rewriteFor(html, side) {
  const fix = (p) => {
    if (side === "play") return isPlayPath(p) || p === "/" || /^\/(assets\/|\?|#)/.test(p) ? p : cfg.siteUrl + p;
    return isPlayPath(p) ? cfg.playUrl + p : p;
  };
  return html
    .replace(RE_ABS, (m, p) => (isPlayPath(p) ? cfg.playUrl + p : m))
    .replace(/(\s(?:href|src|action)=")(\/(?!\/)[^"]*)"/g, (m, a, p) => `${a}${fix(p)}"`)
    .replace(/("p":")(\/(?!\/)[^"]*)"/g, (m, a, p) => `${a}${fix(p)}"`); // 검색·즐겨찾기 색인(JSON)
}
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const relOf = (root, f) => "/" + path.relative(root, f).split(path.sep).join("/");
const SPLIT_REPORT = { moved: 0, stubs: 0, mainRewritten: 0 };
if (SPLIT) {
  if (cfg.basePath) throw new Error("P2-77 오락실 분리는 자체 도메인(SITE_URL에 경로 없음)에서만 됩니다");
  fs.rmSync(DIST_PLAY, { recursive: true, force: true });
  fs.mkdirSync(DIST_PLAY, { recursive: true });
  fs.cpSync(path.join(DIST, "assets"), path.join(DIST_PLAY, "assets"), { recursive: true });
  const movedTo = new Map(MOVED_ALL);
  const stubFor = []; // 본 사이트에 남길 이동 쪽
  for (const pre of PLAY_PREFIXES) {
    const dir = path.join(DIST, pre);
    if (!fs.existsSync(dir)) continue;
    for (const f of walk(dir)) {
      const rel = relOf(DIST, f), out = path.join(DIST_PLAY, rel);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (f.endsWith(".html")) fs.writeFileSync(out, rewriteFor(fs.readFileSync(f, "utf8"), "play"));
      else fs.copyFileSync(f, out);
      SPLIT_REPORT.moved++;
      if (f.endsWith("index.html")) stubFor.push(rel.replace(/index\.html$/, ""));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const p of stubFor) {
    const to = cfg.playUrl + (movedTo.get(p) || p); // 옛 옛 주소(/me/… 등)는 한 번에 최종 주소로
    const file = path.join(DIST, p, "index.html");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stubHtml(to));
    SPLIT_REPORT.stubs++;
  }
  // 본 사이트 → 오락실 바로가기(홈 한 줄). 기기 기록을 옮겨 주는 이동 쪽
  fs.mkdirSync(path.join(DIST, "go-play"), { recursive: true });
  fs.writeFileSync(path.join(DIST, "go-play", "index.html"), stubHtml(cfg.playUrl + "/"));
  // 본 사이트 쪽 HTML·색인: 오락실 링크를 play 주소로
  for (const f of walk(DIST)) {
    if (!f.endsWith(".html") || f.includes(`${path.sep}go-play${path.sep}`) || stubFor.some((p) => f === path.join(DIST, p, "index.html"))) continue;
    const h0 = fs.readFileSync(f, "utf8"), h1 = rewriteFor(h0, "main");
    if (h1 !== h0) { fs.writeFileSync(f, h1); SPLIT_REPORT.mainRewritten++; }
  }
  // 본 사이트 404: 오락실 경로면 play 주소로(이동 쪽이 없는 주소 대비)
  {
    const f = path.join(DIST, "404.html");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("</head>", `<script>(function(){var p=location.pathname;if(${JSON.stringify(PLAY_PREFIXES)}.some(function(x){return p.indexOf(x)===0}))location.replace(${JSON.stringify(cfg.playUrl)}+p+location.search+location.hash)})()</script>\n</head>`));
  }
  // 즐겨찾기 색인: 사이트마다 다른 쪽 주소는 절대 주소로
  for (const [root, side] of [[DIST, "main"], [DIST_PLAY, "play"]]) { const f = path.join(root, "assets", "fav-index.js"); fs.writeFileSync(f, rewriteFor(fs.readFileSync(path.join(DIST, "assets", "fav-index.js"), "utf8"), side)); }
  // 오락실 첫 화면·404·사이트맵·robots·ads.txt·CNAME
  fs.writeFileSync(path.join(DIST_PLAY, "index.html"), rewriteFor(playHomeOut, "play"));
  fs.writeFileSync(path.join(DIST_PLAY, "404.html"), rewriteFor(layout({ title: "페이지를 찾을 수 없어요", desc: "요청하신 페이지를 찾을 수 없어요.", path: "/404.html", site: "play", noindex: true, body: `<script>(function(){var p=location.pathname;if(p!=="/"&&!${JSON.stringify(PLAY_PREFIXES)}.some(function(x){return p.indexOf(x)===0}))location.replace(${JSON.stringify(cfg.siteUrl)}+p+location.search+location.hash)})()</script><section class="hero"><h1>앗, 길을 잃었어요</h1><p class="lead">주소가 바뀌었거나 없는 페이지예요. ${esc(cfg.playName)} 첫 화면에서 다시 골라 보세요.</p><p><a class="btn" href="/">${esc(cfg.playName)} 첫 화면</a></p></section>` }), "play").replace(`<link rel="canonical" href="${abs("/404.html")}">`, ""));
  const ploc = (p) => (p === PLAY_HOME_KEY ? cfg.playUrl + "/" : cfg.playUrl + p);
  fs.writeFileSync(path.join(DIST_PLAY, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[PLAY_HOME_KEY, ...playMap].map((p) => `  <url><loc>${ploc(p)}</loc><lastmod>${lastmod[p]}</lastmod></url>`).join("\n")}\n</urlset>\n`);
  fs.writeFileSync(path.join(DIST_PLAY, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${cfg.playUrl}/sitemap.xml\n`);
  if (cfg.adsenseClient) fs.writeFileSync(path.join(DIST_PLAY, "ads.txt"), `google.com, ${cfg.adsenseClient.replace("ca-", "")}, DIRECT, f08c47fec0942fa0\n`);
  fs.writeFileSync(path.join(DIST_PLAY, "30bca7c192cf6710fc3afdf9ab9c522d.txt"), "30bca7c192cf6710fc3afdf9ab9c522d"); // P2-86 IndexNow 키를 오락실 주소에도(신년운세 등 오락실 쪽 색인 요청용)
  fs.writeFileSync(path.join(DIST_PLAY, "CNAME"), new URL(cfg.playUrl).hostname + "\n");
}
fs.writeFileSync(path.join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${mainMap.map((p) => `  <url><loc>${abs(p)}</loc><lastmod>${lastmod[p]}</lastmod></url>`).join("\n")}\n</urlset>\n`);
fs.writeFileSync(path.join(DIST, "30bca7c192cf6710fc3afdf9ab9c522d.txt"), "30bca7c192cf6710fc3afdf9ab9c522d"); // IndexNow 키(네이버·빙 색인 요청용, 공개 파일)
fs.writeFileSync(path.join(DIST, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${abs("/sitemap.xml")}\n`);
const rssItems = [...UTILS.map((x) => [x.title, x.path, x.desc]), ...TOOLS.map((x) => [x.title, x.path, x.desc]), /* P2-75 16유형 해설(noindex)은 RSS에서 뺌 */ ...GUIDES.map((g) => [g.title, g.path, g.desc]), [`${cfg.siteName} 업데이트 기록`, "/updates/", UPDATES[0].items.map((x) => x.t).join(" ").slice(0, 200)]].filter(([, p]) => mainMap.includes(p)); // P2-75 색인 페이지만 // P2-77 본 사이트 쪽만
fs.writeFileSync(path.join(DIST, "rss.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(cfg.siteName)}</title><link>${abs("/")}</link><description>${esc(cfg.tagline)}</description><language>ko</language>\n${rssItems.map(([ti, p, d]) => `<item><title>${esc(ti)}</title><link>${abs(p)}</link><guid>${abs(p)}</guid><description>${esc(d)}</description><pubDate>${new Date(`${lastmod[p] || today}T00:00:00+09:00`).toUTCString()}</pubDate></item>`).join("\n")}\n</channel></rss>\n`);
// 자체 도메인(basePath "")이면 CNAME도 만들어 둠. GitHub Actions로 배포할 때는 이 파일이 쓰이지 않고 저장소 Settings → Pages의 Custom domain 값이 기준(문서 확인)
{ const host = new URL(cfg.siteUrl).hostname; if (cfg.basePath === "" && !host.endsWith(".github.io")) fs.writeFileSync(path.join(DIST, "CNAME"), host + "\n"); }
if (cfg.adsenseClient) fs.writeFileSync(path.join(DIST, "ads.txt"), `google.com, ${cfg.adsenseClient.replace("ca-", "")}, DIRECT, f08c47fec0942fa0\n`);

// P2-75 점검: 업데이트 기록의 바로 가기 주소가 실제 페이지인지, 툴 시험 방법이 빠진 툴
for (const g of UPDATES) for (const x of g.items) if (x.go && !pageHtml.has(x.go)) warnings.push(`updates.mjs ${g.d}: 없는 주소 ${x.go}`);
if (toolTestMissing.length) warnings.push(`「이 툴을 시험한 방법」 없음(content/tool-tests.mjs): ${toolTestMissing.join(", ")}`);
console.log(`✔ P2-75: 허브 안내 ${Object.entries(HUB_LEN).map(([k, n]) => `${k} ${n}자`).join(", ")} · 툴 머리 표시 ${nToolMeta}쪽 · 가이드 ${GUIDE_REPORT.length}편(${GUIDE_REPORT.map((r) => `${r.path} ${r.len}자${r.noindex ? " noindex" : ""}`).join(", ")})${GUIDES_SKIPPED.length ? ` · 초안이라 건너뜀 ${GUIDES_SKIPPED.join(", ")}` : ""} · 업데이트 기록 ${UPDATES.length}일`);
// P2-77 점검(재신청 체크리스트): ① 색인 쪽 본문 1,000자 이상(공백 포함, <main> 안 보이는 글자) ② noindex 쪽에 광고 스크립트 0 ③ 본 사이트 색인 쪽에 오락실·랜덤채팅 링크(바로가기 한 줄 제외)
const MIN_TEXT = 1000;
const mainText = (html) => { const m = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html); return (m ? m[1] : "").replace(/<(script|style|svg|template)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&[a-z#0-9]+;/g, "x").replace(/\s+/g, " ").trim(); };
const AUDIT = { short: [], adOnNoindex: 0, noindexPages: 0, indexPages: 0, playLinks: [] };
// P2-86 점검(색인 쪽마다): ① title·meta description 겹침 0(사이트별) ② h1 정확히 1개 ③ 제목 단계 건너뜀 0(h1 → h3처럼) ④ canonical = og:url
// ⑤ 「자세히 보기」 접기가 있는 쪽은 접기 안 글자(공백 빼고) FOLD_MIN자 이상, 접기 제목이 쪽 주제를 말함(「자세히 보기」 그대로 아님)
// title 60자 안팎·description 80~150자는 원고(05팀 가이드 포함)에 따라 달라서 경고 대신 벗어난 쪽 수만 알림
const FOLD_MIN = 800;
const SEO = { title: new Map(), desc: new Map(), h1: [], skip: [], canon: [], fold: [], label: [], len: [] };
function seoAudit(html, side, rel) {
  const key = `${side === "play" ? "play" : ""}${rel}`;
  const get = (re) => ((html.match(re) || [])[1] || "");
  const title = get(/<title>([^<]*)<\/title>/), desc = get(/<meta name="description" content="([^"]*)"/);
  for (const [m, v] of [[SEO.title, `${side}|${title}`], [SEO.desc, `${side}|${desc}`]]) m.set(v, [...(m.get(v) || []), key]);
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) SEO.h1.push(`${key} h1 ${h1}개`);
  const main = (/<main[^>]*>([\s\S]*?)<\/main>/.exec(html) || [, ""])[1].replace(/<(script|style|svg|template)[\s\S]*?<\/>/g, " ");
  let prev = 1; for (const m of main.matchAll(/<h([1-6])[\s>]/g)) { const h = +m[1]; if (h > prev + 1) { SEO.skip.push(`${key} h${prev}→h${h}`); break; } prev = h; }
  const canon = get(/<link rel="canonical" href="([^"]*)"/), og = get(/<meta property="og:url" content="([^"]*)"/);
  if (!canon || canon !== og) SEO.canon.push(key);
  const i = main.indexOf('<details class="more">');
  if (i >= 0) {
    const re = /<details[\s>]|<\/details>/g; re.lastIndex = i; let d = 0, m, end = main.length;
    while ((m = re.exec(main))) { if (m[0][1] === "/") { if (!--d) { end = m.index; break; } } else d++; }
    const fold = main.slice(i, end), label = ((/<summary>([^<]*)<\/summary>/.exec(fold) || [])[1] || "");
    const n = fold.replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "x").replace(/\s/g, "").length;
    if (n < FOLD_MIN) SEO.fold.push(`${key} ${n}자`);
    if (!label || label === "자세히 보기") SEO.label.push(key);
  }
  const tl = [...title].length, dl = [...desc].length;
  if (tl > 65 || dl < 80 || dl > 150) SEO.len.push(`${key}(title ${tl}·desc ${dl})`);
}
for (const [root, side] of [[DIST, "main"], ...(SPLIT ? [[DIST_PLAY, "play"]] : [])]) {
  for (const f of walk(root)) {
    if (!f.endsWith(".html")) continue;
    const html = fs.readFileSync(f, "utf8"), rel = relOf(root, f).replace(/index\.html$/, "");
    const noidx = /<meta name="robots" content="noindex/.test(html);
    if (noidx) { AUDIT.noindexPages++; if (html.includes("adsbygoogle.js")) AUDIT.adOnNoindex++; continue; }
    AUDIT.indexPages++;
    seoAudit(html, side, rel); // P2-86
    const n = mainText(html).length;
    if (n < MIN_TEXT) AUDIT.short.push(`${side === "play" ? "play" : ""}${rel} ${n}자`);
    if (side === "main" && SPLIT) {
      // P2-77b 예외는 두 곳만: 머리글 알약(data-play-link="nav", 쪽마다 정확히 1개) + 홈 운세 카드 줄(data-play-link="banner", 홈에만 1개). 그 밖의 오락실·랜덤채팅·/go-play/ 링크는 0
      // P2-84 운세 카드 줄은 하단 띠 → 히어로 검색창 위로 옮김(대표님 제안·COO 승인). 링크는 운세 3개만(버튼 삭제)
      const nNav = (html.match(/<a class="nav-play"[^>]*data-play-link="nav"/g) || []).length;
      const nBan = (html.match(/data-play-link="banner"/g) || []).length;
      let rest = html.replace(/<a class="nav-play"[^>]*data-play-link="nav"[^>]*>/, "");
      if (rel === "/") rest = rest.replace(/<ul class="luck3"[\s\S]*?<\/ul>/, "");
      const bad = (rest.match(/href="(https:\/\/(play\.penguintools\.kr|www\.random7942\.com)[^"]*|\/go-play\/[^"]*)"/g) || []).length;
      const banLinks = rel === "/" ? ((html.match(/<ul class="luck3"[^]*?<\/ul>/) || [""])[0].match(/<a /g) || []).length : 0;
      if (rel === "/" && banLinks !== 4) AUDIT.playLinks.push(`${rel} 운세 카드 링크 ${banLinks}개(운세 3 + 랜덤7942 1 = 4개여야 함)`);
      if (rel === "/" && !/<div class="hero-side"><ul class="luck3"/.test(html)) AUDIT.playLinks.push(`${rel} 운세 카드 줄이 히어로 검색창 위에 없음`);
      if (bad || nNav !== 1 || nBan !== (rel === "/" ? 1 : 0)) AUDIT.playLinks.push(`${rel} 기타 ${bad}·머리글 ${nNav}·배너 ${nBan}`);
    }
  }
}
if (AUDIT.short.length) warnings.push(`색인 쪽 본문 ${MIN_TEXT}자 미만: ${AUDIT.short.join(", ")}`);
{ // P2-86
  const dup = (m) => [...m].filter(([, v]) => v.length > 1).map(([k, v]) => `「${k.split("|").slice(1).join("|").slice(0, 30)}」 ${v.join("·")}`);
  const dT = dup(SEO.title), dD = dup(SEO.desc);
  if (dT.length) warnings.push(`P2-86 title 겹침: ${dT.join(", ")}`);
  if (dD.length) warnings.push(`P2-86 meta description 겹침: ${dD.join(", ")}`);
  if (SEO.h1.length) warnings.push(`P2-86 h1이 1개가 아님: ${SEO.h1.join(", ")}`);
  if (SEO.skip.length) warnings.push(`P2-86 제목 단계 건너뜀: ${SEO.skip.join(", ")}`);
  if (SEO.canon.length) warnings.push(`P2-86 canonical과 og:url 다름: ${SEO.canon.join(", ")}`);
  if (SEO.fold.length) warnings.push(`P2-86 접기 안 글 ${FOLD_MIN}자 미만: ${SEO.fold.join(", ")}`);
  if (SEO.label.length) warnings.push(`P2-86 접기 제목이 「자세히 보기」 그대로: ${SEO.label.join(", ")}`);
  console.log(`✔ P2-86 점검: 색인 ${AUDIT.indexPages}쪽 title·description 겹침 ${dT.length}·${dD.length} · h1≠1 ${SEO.h1.length} · 제목 건너뜀 ${SEO.skip.length} · canonical≠og:url ${SEO.canon.length} · 접기 ${FOLD_MIN}자 미만 ${SEO.fold.length} · 접기 제목 일반어 ${SEO.label.length} · 툴 접기 글 속 툴 링크 ${Object.values(LINKED).reduce((a, b) => a + b, 0)}개(${Object.keys(LINKED).length}개 툴)`);
  if (SEO.len.length) console.log(`  (참고) title 65자 초과·description 80~150자 밖 ${SEO.len.length}쪽: ${SEO.len.join(", ")}`);
}
if (AUDIT.adOnNoindex) warnings.push(`noindex 쪽에 광고 스크립트 ${AUDIT.adOnNoindex}쪽`);
if (AUDIT.playLinks.length) warnings.push(`본 사이트 색인 쪽에 오락실·랜덤채팅 링크: ${AUDIT.playLinks.join(", ")}`);
console.log(`✔ P2-77 점검: 색인 ${AUDIT.indexPages}쪽(1,000자 미만 ${AUDIT.short.length}) · noindex ${AUDIT.noindexPages}쪽(광고 스크립트 ${AUDIT.adOnNoindex}) · 본 사이트 오락 링크(머리글 알약·홈 운세 카드 줄 외) 어긋난 쪽 ${AUDIT.playLinks.length}`);
if (SPLIT) console.log(`✔ P2-77 분리: 오락실 파일 ${SPLIT_REPORT.moved}개 → dist-play/ (색인 ${playMap.length + 1}쪽, ${cfg.playUrl}) · 본 사이트 이동 쪽 ${SPLIT_REPORT.stubs}개 + /go-play/ · 링크 고친 본 사이트 쪽 ${SPLIT_REPORT.mainRewritten}개`);
// P2-78 점검: ① 상황별 5묶음 = 허브 1:1 — 본 사이트 툴마다 홈 카드·허브 목록·이동 경로·머리 표시·추천 첫 칸이 같은 묶음 ② 컨셉 문구(홈 h1·부제·title·meta·소개)에 타사 상표·사칭 문구 0
{
  const bad = [];
  const hubOf = (id) => MAIN_CATS.filter((k) => utilsIn(k).some((x) => x.id === id));
  const home = pageHtml.get("/") || "";
  for (const x of MAIN_UTILS) {
    const hubs = hubOf(x.id), want = UCATS[x.cat].name;
    if (hubs.length !== 1 || hubs[0] !== x.cat) bad.push(`${x.id}: 허브 ${hubs.join("+") || "없음"}`);
    const homeCat = (home.match(/<section class="tcat t-(\w+)" id="cat-\w+"[^]*?<\/section>/g) || []).filter((sec) => sec.includes(`href="${u(x.path)}"`)).map((sec) => sec.match(/t-(\w+)/)[1]);
    if (homeCat.length !== 1 || homeCat[0] !== x.cat) bad.push(`${x.id}: 홈 카드 ${homeCat.join("+") || "없음"}`);
    const h = pageHtml.get(x.path) || "";
    const crumb = (h.match(/<nav class="crumbs"[^>]*>([\s\S]*?)<\/nav>/) || [])[1] || "";
    if (!crumb.includes(`href="${u(`/${x.cat}/`)}">${esc(want)}</a>`)) bad.push(`${x.id}: 이동 경로`);
    if (h.includes(`<span class="eyebrow">${esc(want)}</span>`)) bad.push(`${x.id}: 머리 묶음 표시 남음(12/4 정리: 이동 경로로 대신)`);
    const r0 = x.id === "aptmap" ? null : recoIds(x)[0];
    if (r0 && utilById[r0].cat !== x.cat && utilsIn(x.cat).length > 1) bad.push(`${x.id}: 추천 첫 칸 ${r0}`);
  }
  // P2-83 머리글 메뉴·푸터 묶음 줄을 지워서 「메뉴에 묶음이 있는지」 대신 「홈 카드 『모두 ›』가 묶음 허브로 가는지」를 봄(허브 내부 링크 유지)
  for (const k of MAIN_CATS) if (!home.includes(`<a class="tcat-more" href="${u(`/${k}/`)}"`)) bad.push(`홈에 ${UCATS[k].name} 허브 링크(모두 ›) 없음`);
  if (HOME_H1_LINES.join(" ") !== HOME_H1) bad.push("홈 h1 세 줄 ≠ HOME_H1");
  if (/new-tag|new-band|>NEW</.test(home)) bad.push("홈에 NEW 표시 남음");
  if (MAIN_CATS.join() !== HOME_CAT_ORDER.join()) bad.push(`묶음 순서 ${MAIN_CATS.join()} ≠ 홈 ${HOME_CAT_ORDER.join()}`);
  if (bad.length) warnings.push(`P2-78 묶음 불일치: ${bad.join(", ")}`);
  // C절 공통 틀 27/27: 사용 예시 표(3줄 이상)·FAQPage·관련 가이드·최종 검토일이 툴 쪽마다 있는지(공식 출처는 해당 툴만)
  const frameMiss = [];
  for (const x of MAIN_UTILS) {
    const h = pageHtml.get(x.path) || "";
    const miss = [!COMMON.ex.includes(x.id) || !h.includes('class="tool-ex"') ? "예시표" : "", !h.includes('"@type":"FAQPage"') ? "FAQ" : "", !h.includes("rel-guides") ? "가이드" : "", !h.includes("최종 검토일") ? "검토일" : ""].filter(Boolean);
    if (miss.length) frameMiss.push(`${x.id}(${miss.join("·")})`);
  }
  const nFrame = MAIN_UTILS.length - frameMiss.length;
  if (frameMiss.length) warnings.push(`P2-78 툴 공통 틀 ${nFrame}/${MAIN_UTILS.length} 적용 — 빠진 곳: ${frameMiss.join(", ")}`);
  if (COMMON.payMismatch.length) warnings.push(`P2-78 월급·퇴사 예시표가 화면 실측값과 다름: ${COMMON.payMismatch.join(", ")}`);
  console.log(`✔ P2-78 툴 공통 틀 ${nFrame}/${MAIN_UTILS.length} 적용(사용 예시·FAQPage·관련 가이드·최종 검토일), 공식 출처 ${COMMON.src.length}개 툴 · 요율 기준일 ${BUILD_DAY} → ${PAY.year}년 요율${PAY.switched ? "(2027 확정분 자동 적용)" : ""}`);
  const CONCEPT_BAN = /한글|한컴|엑셀|워드|파워포인트|오피스|Excel|Word|Hancom|공식|정부 인증|인증받은|정확 보장|100% 정확|보장/;
  const about = (pages.about.body[0] || {}).p || "";
  const concept = [["홈 h1", HOME_H1], ["부제", HOME_SUB], ["홈 title", `${cfg.siteName} — ${HOME_H1}`], ["홈 meta", HOME_DESC.split(". ")[0]], ["소개 첫 문단", fill(about).split(". ")[0]], ["사이트 이름", cfg.siteName]];
  const ban = concept.filter(([, s]) => CONCEPT_BAN.test(s)).map(([n, s]) => `${n}(${s.match(CONCEPT_BAN)[0]})`);
  if (ban.length) warnings.push(`P2-78 컨셉 문구 금지어: ${ban.join(", ")}`);
  if (!/직장인/.test(HOME_SUB) || !/직장인/.test(HOME_DESC) || !/직장인/.test(fill(about))) warnings.push("P2-78 「직장인」이 부제·meta·소개 중 빠짐");
  console.log(`✔ P2-78 점검: 상황별 ${MAIN_CATS.length}묶음(${MAIN_CATS.map((k) => `${UCATS[k].name} ${utilsIn(k).length}`).join(" · ")}) = 허브 1:1, 툴 ${MAIN_UTILS.length}개 홈·허브·이동 경로·머리 표시·추천 어긋남 ${bad.length} · 컨셉 문구 금지어 ${ban.length}`);
}
// P2-82 결과 미리보기 점검: 문서 툴마다 미리보기 제목·문구가 있는지, 문구의 한도 숫자가 툴 원고(limits)와 같은지, 툴 상자 안에 광고가 없는지
{
  const bad = [];
  for (const [id, v] of Object.entries(PV)) {
    const tool = utilById[id], h = pageHtml.get(tool.path) || "";
    const lim = fill(toolText[id].limits).replace(/,/g, "");
    const nums = (v.limit.match(/\d[\d,]*\s*(MB|장|쪽|개)/g) || []).map((x) => x.replace(/[,\s]/g, ""));
    const miss = nums.filter((x) => !lim.replace(/\s/g, "").includes(x));
    if (miss.length) bad.push(`${id}: 한도 ${miss.join("·")}가 원고에 없음`);
    if (!h.includes("저장될 모양 미리보기")) bad.push(`${id}: 제목 없음`);
    if (!h.includes(esc(`${PV_SAFE} · ${v.limit}`))) bad.push(`${id}: 문구 없음`);
    const st = h.indexOf('<section class="tool-box');
    let boxHtml = "";
    if (st >= 0) { const re = /<section\b|<\/section>/g; re.lastIndex = st; let d = 0, m; while ((m = re.exec(h))) { d += m[0] === "</section>" ? -1 : 1; if (!d) { boxHtml = h.slice(st, re.lastIndex); break; } } }
    if (!boxHtml || boxHtml.includes("adsbygoogle")) bad.push(`${id}: 툴 상자 안 광고 또는 상자 못 찾음`);
    const safeN = (boxHtml.match(/서버로 (올라가지|전송하지)/g) || []).length; // P2-82 2단계: 미리보기 띠가 있는 툴은 서버 문구 한 번만
    if (v.strip && safeN !== 1) bad.push(`${id}: 툴 상자 안 서버 문구 ${safeN}번`);
  }
  if (bad.length) warnings.push(`P2-82 미리보기: ${bad.join(", ")}`);
  console.log(`✔ P2-82 결과 미리보기: 문서 툴 ${Object.keys(PV).length}개(${Object.keys(PV).join("·")}) 제목·문구·한도(원고와 같음)·툴 상자 안 광고 0·서버 문구 한 번(미리보기 띠 ${Object.values(PV).filter((v) => v.strip).length}개 툴) 점검, 어긋남 ${bad.length}`);
}
console.log(`✔ 빌드 완료: ${mainMap.length}개 색인 페이지 → dist/  (SITE_URL=${cfg.siteUrl})`);
if (warnings.length) console.log("⚠ 확인 필요:\n  " + warnings.join("\n  "));
